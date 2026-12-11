import {
  ChannelType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandIntegerOption,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import {
  countPosts,
  deletePost,
  getGuildTimezone,
  getPost,
  listPosts,
  setGuildTimezone,
  setPaused,
  setSchedule,
} from "../db.js";
import {
  BRAND_COLOR,
  MAX_POSTS,
  buildComposeModal,
  describe,
  pingProblem,
  postingProblem,
  preview,
  saveDraft,
  sendPost,
} from "../posts.js";
import { DEFAULT_TIMEZONE, REPEAT_CHOICES, isValidZone, nextSlot, parseWhen, repeatLabel, suggestZones } from "../time.js";
import type { Command } from "../types.js";

type Cmd = ChatInputCommandInteraction<"cached">;

const postOption = (o: SlashCommandIntegerOption) =>
  o.setName("post").setDescription("Which post").setRequired(true).setAutocomplete(true);

/** Options shared by schedule (required channel/when) and edit (all optional). */
function scheduleOptions(s: SlashCommandSubcommandBuilder, required: boolean): SlashCommandSubcommandBuilder {
  return s
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Where to post")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(required),
    )
    .addStringOption((o) =>
      o
        .setName("when")
        .setDescription("First post time, e.g. tomorrow 9am, friday 18:00, 2026-12-31 21:00")
        .setRequired(required)
        .setMaxLength(100),
    )
    .addStringOption((o) =>
      o
        .setName("repeat")
        .setDescription("How often to post (default: once)")
        .addChoices(...REPEAT_CHOICES.map((c) => ({ name: c.name, value: c.value }))),
    )
    .addIntegerOption((o) =>
      o.setName("every_hours").setDescription("Repeat every N hours instead (1 to 168)").setMinValue(1).setMaxValue(168),
    )
    .addStringOption((o) =>
      o.setName("timezone").setDescription("Time zone for 'when' (defaults to the server's)").setAutocomplete(true).setMaxLength(64),
    )
    .addRoleOption((o) => o.setName("ping").setDescription("A role to ping with the post"));
}

const command: Command = {
  data: new SlashCommandBuilder()
    .setName("post")
    .setDescription("Schedule messages that post on their own.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => scheduleOptions(s.setName("schedule").setDescription("Schedule a post. You'll write the message next."), true))
    .addSubcommand((s) =>
      scheduleOptions(
        s.setName("edit").setDescription("Change a post's message, channel, time or repeat.").addIntegerOption(postOption),
        false,
      ).addBooleanOption((o) => o.setName("remove_ping").setDescription("Stop pinging a role")),
    )
    .addSubcommand((s) => s.setName("list").setDescription("Show this server's scheduled posts."))
    .addSubcommand((s) => s.setName("pause").setDescription("Pause a post without deleting it.").addIntegerOption(postOption))
    .addSubcommand((s) => s.setName("resume").setDescription("Resume a paused post.").addIntegerOption(postOption))
    .addSubcommand((s) => s.setName("now").setDescription("Send a post right now (its schedule stays the same).").addIntegerOption(postOption))
    .addSubcommand((s) => s.setName("delete").setDescription("Delete a scheduled post.").addIntegerOption(postOption))
    .addSubcommand((s) =>
      s
        .setName("timezone")
        .setDescription("Set the server's default time zone.")
        .addStringOption((o) =>
          o.setName("zone").setDescription("e.g. America/New_York").setRequired(true).setAutocomplete(true).setMaxLength(64),
        ),
    ),

  async execute(interaction) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply({ content: "Use this in a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    const handlers: Record<string, (i: Cmd) => Promise<void>> = {
      schedule: (i) => compose(i, false),
      edit: (i) => compose(i, true),
      list,
      pause: (i) => togglePause(i, true),
      resume: (i) => togglePause(i, false),
      now: sendNow,
      delete: remove,
      timezone: setTimezone,
    };
    await handlers[interaction.options.getSubcommand()]?.(interaction);
  },

  async autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name === "timezone" || focused.name === "zone") {
      await interaction.respond(suggestZones(focused.value).map((z) => ({ name: z, value: z })));
      return;
    }
    if (!interaction.guildId) return interaction.respond([]);
    const typed = focused.value.toLowerCase();
    const choices = listPosts(interaction.guildId)
      .map((p) => {
        const channel = interaction.guild?.channels.cache.get(p.channel_id)?.name ?? "deleted-channel";
        return { name: `#${p.id} · #${channel} · ${preview(p.content, 50)}`.slice(0, 100), value: p.id };
      })
      .filter((c) => c.name.toLowerCase().includes(typed))
      .slice(0, 25);
    await interaction.respond(choices);
  },
};

const ephemeral = (content: string) => ({ content, flags: MessageFlags.Ephemeral }) as const;

function findPost(interaction: Cmd) {
  return getPost(interaction.options.getInteger("post", true), interaction.guildId);
}

/** /post schedule and /post edit: validate the options, then open the message modal. */
async function compose(interaction: Cmd, editing: boolean) {
  const existing = editing ? findPost(interaction) : undefined;
  if (editing && !existing) return void (await interaction.reply(ephemeral("I couldn't find that post. Check `/post list`.")));
  if (!editing && countPosts(interaction.guildId) >= MAX_POSTS) {
    return void (await interaction.reply(
      ephemeral(`This server has ${MAX_POSTS} scheduled posts, the free limit. Delete one with \`/post delete\` first.`),
    ));
  }

  const zone = interaction.options.getString("timezone") ?? existing?.timezone ?? getGuildTimezone(interaction.guildId) ?? DEFAULT_TIMEZONE;
  if (!isValidZone(zone)) {
    return void (await interaction.reply(ephemeral(`\`${zone}\` isn't a time zone I know. Pick one from the list, like \`America/New_York\`.`)));
  }

  const everyHours = interaction.options.getInteger("every_hours");
  const repeat = everyHours ? `hours:${everyHours}` : (interaction.options.getString("repeat") ?? existing?.repeat ?? "once");

  const channelOpt = interaction.options.getChannel("channel");
  const channel = channelOpt ? interaction.guild.channels.cache.get(channelOpt.id) : interaction.guild.channels.cache.get(existing!.channel_id);
  if (!channel) return void (await interaction.reply(ephemeral("That post's channel was deleted. Pick a new one with the `channel` option.")));
  const problem = postingProblem(channel);
  if (problem) return void (await interaction.reply(ephemeral(problem)));

  const nowSec = Math.floor(Date.now() / 1000);
  let anchorAt: number, runs: number, nextAt: number;
  const whenText = interaction.options.getString("when");
  if (whenText) {
    const at = parseWhen(whenText, zone);
    if (at === null) {
      return void (await interaction.reply(
        ephemeral(`I couldn't read \`${whenText}\` as a time. Try \`tomorrow 9am\`, \`friday 18:00\` or \`2026-12-31 21:00\`.`),
      ));
    }
    if (at < nowSec - 60) return void (await interaction.reply(ephemeral(`<t:${at}:f> is in the past. Pick a future time.`)));
    anchorAt = at;
    runs = 0;
    nextAt = at;
  } else {
    // Editing without a new time: keep the original start and find the next future slot under the (maybe new) repeat.
    anchorAt = existing!.anchor_at;
    const next = existing!.next_at > nowSec && repeat === existing!.repeat ? { runs: existing!.runs, at: existing!.next_at } : nextSlot(anchorAt, repeat, zone, -1, nowSec);
    if (!next) return void (await interaction.reply(ephemeral("That post's time has passed. Give it a new one with the `when` option.")));
    runs = next.runs;
    nextAt = next.at;
  }

  const notes: string[] = [];
  const role = interaction.options.getRole("ping");
  const pingRole = interaction.options.getBoolean("remove_ping") ? null : (role?.id ?? existing?.ping_role ?? null);
  if (role) {
    if (role.id === interaction.guildId) return void (await interaction.reply(ephemeral("Use a regular role, not @everyone.")));
    const warn = pingProblem(channel, role);
    if (warn) notes.push(warn);
  }

  const key = saveDraft({
    postId: existing?.id ?? null,
    guildId: interaction.guildId,
    channelId: channel.id,
    anchorAt,
    runs,
    nextAt,
    repeat,
    timezone: zone,
    pingRole,
    notes,
  });
  const title = existing ? `Edit post #${existing.id}` : `Post in #${channel.name} ${repeatLabel(repeat)}`;
  await interaction.showModal(buildComposeModal(key, title, existing?.content));
}

async function list(interaction: Cmd) {
  const posts = listPosts(interaction.guildId);
  if (!posts.length) {
    return void (await interaction.reply(ephemeral("No scheduled posts yet. Make one with `/post schedule`.")));
  }
  const zone = getGuildTimezone(interaction.guildId) ?? DEFAULT_TIMEZONE;
  const lines = posts.map((p) => {
    const err = p.last_error ? `\n-# ⚠️ Last attempt failed: ${p.last_error}` : "";
    return `${describe(p)}\n> ${preview(p.content, 90)}${err}`;
  });
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`Scheduled posts (${posts.length}/${MAX_POSTS})`)
    .setDescription(lines.join("\n\n").slice(0, 4096))
    .setFooter({ text: `Server time zone: ${zone}` });
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function togglePause(interaction: Cmd, pause: boolean) {
  const post = findPost(interaction);
  if (!post) return void (await interaction.reply(ephemeral("I couldn't find that post. Check `/post list`.")));
  if (!!post.paused === pause) {
    return void (await interaction.reply(ephemeral(`Post #${post.id} is already ${pause ? "paused" : "running"}.`)));
  }
  if (!pause) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (post.next_at <= nowSec) {
      // Repeating posts skip what they missed while paused. A one-off post that's overdue goes out right away.
      const next = nextSlot(post.anchor_at, post.repeat, post.timezone, post.runs, nowSec);
      if (next) setSchedule(post.id, next.runs, next.at);
    }
  }
  setPaused(post.id, pause);
  const updated = getPost(post.id, interaction.guildId)!;
  await interaction.reply(ephemeral(`${pause ? "⏸️ Paused" : "▶️ Resumed"}: ${describe(updated)}`));
}

async function sendNow(interaction: Cmd) {
  const post = findPost(interaction);
  if (!post) return void (await interaction.reply(ephemeral("I couldn't find that post. Check `/post list`.")));
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await sendPost(interaction.client, post);
    await interaction.editReply(`Sent post #${post.id} to <#${post.channel_id}>. Its schedule hasn't changed.`);
  } catch (err) {
    await interaction.editReply(`I couldn't send it: ${(err as Error).message}`);
  }
}

async function remove(interaction: Cmd) {
  const post = findPost(interaction);
  if (!post) return void (await interaction.reply(ephemeral("I couldn't find that post. Check `/post list`.")));
  deletePost(post.id);
  await interaction.reply(ephemeral(`🗑️ Deleted post #${post.id} (${preview(post.content, 60)}).`));
}

async function setTimezone(interaction: Cmd) {
  const zone = interaction.options.getString("zone", true);
  if (!isValidZone(zone)) {
    return void (await interaction.reply(ephemeral(`\`${zone}\` isn't a time zone I know. Pick one from the list, like \`America/New_York\`.`)));
  }
  setGuildTimezone(interaction.guildId, zone);
  await interaction.reply(ephemeral(`Default time zone set to **${zone}**. New posts use it unless you pick another.`));
}

export default command;
