import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { BRAND_COLOR, MAX_POSTS } from "../posts.js";
import type { Command } from "../types.js";

const command: Command = {
  data: new SlashCommandBuilder().setName("help").setDescription("How to use autopost to schedule messages."),
  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor(BRAND_COLOR)
      .setTitle("autopost: messages that post on their own")
      .setDescription(
        [
          "**`/post schedule`** picks a channel, a time and how often to repeat, then you write the message.",
          "• `when` understands things like `tomorrow 9am`, `friday 18:00`, `in 2 hours`, `2026-12-31 21:00`.",
          "• Repeat once, every day, week, 2 weeks, month, or every N hours.",
          "• Add a `ping` role to notify people. Nothing else in the message pings anyone.",
          "",
          "**`/post list`** shows every scheduled post and when it goes out next.",
          "**`/post edit`**, **`/post pause`**, **`/post resume`** and **`/post delete`** manage them.",
          "**`/post now`** sends one right away, handy for a test.",
          "**`/post timezone`** sets the server's default time zone.",
          "",
          `Each server can have up to ${MAX_POSTS} scheduled posts. The \`/post\` commands need **Manage Server** by default; change that under Server Settings → Integrations → autopost.`,
        ].join("\n"),
      );
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};

export default command;
