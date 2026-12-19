const { serverLabel } = require("./serverLabel");
const { Routes } = require("discord.js");

// Fields Discord fills in with a default when a command leaves them out. They are
// only compared when this bot sets them, so Discord's defaults don't count as changes.
const DEFAULTED_FIELDS = new Set([
  "contexts",
  "integration_types",
  "default_member_permissions",
  "default_permission",
  "dm_permission",
  "nsfw",
]);

const COMPARED_FIELDS = [
  "type",
  "name",
  "name_localizations",
  "description",
  "description_localizations",
  "required",
  "autocomplete",
  "choices",
  "value",
  "channel_types",
  "min_value",
  "max_value",
  "min_length",
  "max_length",
  "options",
  ...DEFAULTED_FIELDS,
];

function isEmpty(value) {
  return (
    value === undefined ||
    value === null ||
    value === false ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

function normalize(value, wanted) {
  if (Array.isArray(value)) {
    const items = value.map((item, index) => normalize(item, Array.isArray(wanted) ? wanted[index] : undefined));
    // Discord may return these in another order; their order doesn't matter.
    return items.every((item) => typeof item === "number") ? [...items].sort((a, b) => a - b) : items;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const result = {};
  for (const field of COMPARED_FIELDS) {
    if (DEFAULTED_FIELDS.has(field) && (wanted === undefined || isEmpty(wanted[field]))) {
      continue;
    }
    if (!isEmpty(value[field])) {
      result[field] = normalize(value[field], wanted?.[field]);
    }
  }
  return result;
}

function commandKey(command) {
  return `${command.type ?? 1}:${command.name}`;
}

/** True when the commands registered with Discord already match the wanted ones. */
function commandsMatch(wanted, existing) {
  if (wanted.length !== existing.length) {
    return false;
  }
  const existingByKey = new Map(existing.map((command) => [commandKey(command), command]));
  return wanted.every((command) => {
    const current = existingByKey.get(commandKey(command));
    if (!current) {
      return false;
    }
    const want = { type: 1, ...command };
    const have = { type: 1, ...current };
    return JSON.stringify(normalize(want, want)) === JSON.stringify(normalize(have, want));
  });
}

/**
 * Makes the bot's slash commands exactly match `commands` in one place (one server
 * when guildId is set, otherwise everywhere), and removes copies left in the other
 * place so nothing shows up twice. Only writes to Discord when something differs.
 */
async function syncCommands({
  rest,
  clientId,
  guildId = null,
  guildIds = [],
  guildNames = new Map(),
  commands,
  // Commands only for the bot's owner, registered in that one server.
  ownerGuildId = null,
  ownerCommands = [],
  log = console,
}) {
  const toJSON = (command) => (typeof command.toJSON === "function" ? command.toJSON() : command);
  const ownerWanted = ownerGuildId ? ownerCommands.map(toJSON) : [];
  // In development mode (guildId set) the owner commands join the others when it's the same server.
  const sameServer = Boolean(guildId && ownerGuildId === guildId);
  const wanted = [...commands.map(toJSON), ...(sameServer ? ownerWanted : [])];
  const target = guildId ? Routes.applicationGuildCommands(clientId, guildId) : Routes.applicationCommands(clientId);
  const where = guildId ? "the configured server" : "all servers";

  const existing = await rest.get(target);
  let registered = existing;
  if (commandsMatch(wanted, existing)) {
    (log.debug ?? log.info)(`Slash commands for ${where} are up to date.`);
  } else {
    registered = await rest.put(target, { body: wanted });
    log.info(`Refreshed slash commands for ${where}.`);
  }

  // Commands in the other place are either duplicates of these or left over from
  // an older version, so both are removed.
  const wantedKeys = new Set(wanted.map(commandKey));
  const strayPlaces = guildId
    ? [{ route: Routes.applicationCommands(clientId), label: "global" }]
    : guildIds
        .filter((id) => id && id !== ownerGuildId)
        .map((id) => ({ route: Routes.applicationGuildCommands(clientId, id), label: `server ${serverLabel(guildNames.get(id), id)}` }));

  let duplicates = 0;
  let leftovers = 0;
  for (const { route, label } of strayPlaces) {
    try {
      const stray = await rest.get(route);
      if (stray.length === 0) {
        continue;
      }
      await rest.put(route, { body: [] });
      const duplicateCount = stray.filter((command) => wantedKeys.has(commandKey(command))).length;
      duplicates += duplicateCount;
      leftovers += stray.length - duplicateCount;
    } catch (error) {
      log.error(`Couldn't check ${label} slash commands for duplicates: ${error.message}`);
    }
  }
  if (duplicates > 0 || leftovers > 0) {
    const parts = [];
    if (duplicates > 0) parts.push(`${duplicates} duplicate${duplicates === 1 ? "" : "s"}`);
    if (leftovers > 0) parts.push(`${leftovers} old command${leftovers === 1 ? "" : "s"}`);
    log.info(`Removed ${parts.join(" and ")}.`);
  }

  const ids = Object.fromEntries(registered.map((command) => [command.name, command.id]));
  if (ownerGuildId && !sameServer) {
    // The owner's server has only the owner commands; the others come from the global list.
    try {
      const route = Routes.applicationGuildCommands(clientId, ownerGuildId);
      const existingOwner = await rest.get(route);
      let ownerRegistered = existingOwner;
      if (!commandsMatch(ownerWanted, existingOwner)) {
        ownerRegistered = await rest.put(route, { body: ownerWanted });
        log.info(`Refreshed owner commands in server ${serverLabel(guildNames.get(ownerGuildId), ownerGuildId)}.`);
      }
      for (const command of ownerRegistered) {
        ids[command.name] = command.id;
      }
    } catch (error) {
      log.error(`Couldn't register owner commands in server ${ownerGuildId}: ${error.message}. Is the bot in that server?`);
    }
  }
  return ids;
}

module.exports = { syncCommands, commandsMatch };
