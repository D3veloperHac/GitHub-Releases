const test = require("node:test");
const assert = require("node:assert/strict");
const { Routes } = require("discord.js");
const { syncCommands, commandsMatch } = require("../src/bot/commandSync");
const { commands } = require("../src/bot/commands");

const quiet = { info() {}, error() {} };
let nextId = 1;

// Echo a command the way Discord returns it: with ids and default fields filled in.
function asDiscordReturns(command) {
  const strip = (option) => {
    const copy = { ...option };
    if (copy.autocomplete === false) delete copy.autocomplete;
    if (copy.options) copy.options = copy.options.map(strip);
    return copy;
  };
  return {
    id: String(nextId++),
    application_id: "app",
    version: "1",
    type: 1,
    default_member_permissions: null,
    dm_permission: true,
    nsfw: false,
    integration_types: [0],
    contexts: null,
    name_localizations: null,
    description_localizations: null,
    ...strip(command),
  };
}

function fakeRest(initial) {
  const places = new Map(Object.entries(initial));
  const calls = [];
  return {
    calls,
    places,
    async get(route) {
      calls.push(["get", route]);
      return places.get(route) ?? [];
    },
    async put(route, { body }) {
      calls.push(["put", route]);
      const saved = body.map(asDiscordReturns);
      places.set(route, saved);
      return saved;
    },
  };
}

const wanted = commands.map((command) => command.toJSON());
const global = Routes.applicationCommands("app");
const server = (id) => Routes.applicationGuildCommands("app", id);

test("commands Discord already has are not rewritten", async () => {
  const rest = fakeRest({ [global]: wanted.map(asDiscordReturns) });
  const ids = await syncCommands({ rest, clientId: "app", guildIds: ["1", "2"], commands, log: quiet });
  assert.equal(rest.calls.filter(([kind]) => kind === "put").length, 0);
  assert.deepEqual(Object.keys(ids).sort(), wanted.map((c) => c.name).sort());
});

test("changed commands are refreshed", async () => {
  const old = wanted.map(asDiscordReturns);
  old[0] = { ...old[0], description: "Old description" };
  const rest = fakeRest({ [global]: old });
  await syncCommands({ rest, clientId: "app", commands, log: quiet });
  assert.deepEqual(rest.calls.filter(([kind]) => kind === "put"), [["put", global]]);
  assert.ok(commandsMatch(wanted, rest.places.get(global)));
});

test("a missing or extra command counts as a change", () => {
  const current = wanted.map(asDiscordReturns);
  assert.equal(commandsMatch(wanted, current.slice(1)), false);
  assert.equal(commandsMatch(wanted, [...current, asDiscordReturns({ name: "old", description: "x" })]), false);
});

test("duplicate server copies are removed, and empty servers are left alone", async () => {
  const logs = [];
  const rest = fakeRest({
    [global]: wanted.map(asDiscordReturns),
    [server("1")]: wanted.map(asDiscordReturns),
  });
  await syncCommands({
    rest, clientId: "app", guildIds: ["1", "2"], commands,
    log: { info: (m) => logs.push(m), error() {} },
  });
  assert.deepEqual(rest.calls.filter(([kind]) => kind === "put"), [["put", server("1")]]);
  assert.deepEqual(rest.places.get(server("1")), []);
  assert.ok(logs.some((m) => m.includes(`${wanted.length} duplicates`)));
});

test("with a configured server, global copies are removed", async () => {
  const rest = fakeRest({ [global]: wanted.map(asDiscordReturns) });
  await syncCommands({ rest, clientId: "app", guildId: "9", commands, log: quiet });
  assert.deepEqual(rest.places.get(global), []);
  assert.ok(commandsMatch(wanted, rest.places.get(server("9"))));
});

test("one server that can't be checked doesn't stop the rest", async () => {
  const rest = fakeRest({ [global]: wanted.map(asDiscordReturns), [server("2")]: wanted.map(asDiscordReturns) });
  const get = rest.get;
  rest.get = async (route) => {
    if (route === server("1")) throw new Error("Missing Access");
    return get(route);
  };
  await syncCommands({ rest, clientId: "app", guildIds: ["1", "2"], commands, log: quiet });
  assert.deepEqual(rest.places.get(server("2")), []);
});

test("owner commands go only to the owner's server, and stay there on restart", async () => {
  const { ownerCommands } = require("../src/bot/commands");
  const rest = fakeRest({ [global]: wanted.map(asDiscordReturns) });
  const ids = await syncCommands({
    rest, clientId: "app", guildIds: ["1", "9"], commands, ownerGuildId: "9", ownerCommands, log: quiet,
  });
  assert.deepEqual(rest.places.get(server("9")).map((command) => command.name), ["broadcast"]);
  assert.ok(!rest.places.get(global).some((command) => command.name === "broadcast"));
  assert.ok(ids.broadcast && ids.repo);
  rest.calls.length = 0;
  await syncCommands({ rest, clientId: "app", guildIds: ["1", "9"], commands, ownerGuildId: "9", ownerCommands, log: quiet });
  assert.deepEqual(rest.calls.filter(([kind]) => kind === "put"), [], "nothing rewritten or removed");
});
