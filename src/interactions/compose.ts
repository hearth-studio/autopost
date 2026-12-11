import { MessageFlags, type ModalSubmitInteraction } from "discord.js";
import { countPosts, createPost, getPost, updatePost } from "../db.js";
import { MAX_POSTS, describe, takeDraft } from "../posts.js";

/** Saves a new or edited post once its message has been written in the modal. */
export async function handleComposeSubmit(interaction: ModalSubmitInteraction): Promise<void> {
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const draft = takeDraft(interaction.customId.split(":")[1] ?? "");
  if (!draft || draft.guildId !== interaction.guildId) {
    return void (await reply("That took longer than 15 minutes (or I restarted), so the settings expired. Run the command again."));
  }
  const content = interaction.fields.getTextInputValue("content").trim();
  if (!content) return void (await reply("The message can't be empty."));

  const fields = {
    channelId: draft.channelId,
    content,
    pingRole: draft.pingRole,
    timezone: draft.timezone,
    anchorAt: draft.anchorAt,
    repeat: draft.repeat,
  };

  let id: number;
  if (draft.postId === null) {
    if (countPosts(draft.guildId) >= MAX_POSTS) {
      return void (await reply(`This server already has ${MAX_POSTS} scheduled posts, the free limit.`));
    }
    id = createPost({ ...fields, guildId: draft.guildId, creatorId: interaction.user.id });
  } else {
    if (!getPost(draft.postId, draft.guildId)) return void (await reply("That post was deleted while you were editing it."));
    id = draft.postId;
    updatePost(id, { ...fields, runs: draft.runs, nextAt: draft.nextAt });
  }

  const post = getPost(id, draft.guildId)!;
  const lines = [`${draft.postId === null ? "✅ Scheduled" : "✏️ Updated"}: ${describe(post)}`];
  if (post.paused) lines.push("It's still paused. Use `/post resume` to turn it back on.");
  lines.push(...draft.notes.map((n) => `⚠️ ${n}`));
  if (draft.postId === null) lines.push("-# Use `/post now` to send a test, or `/post list` to see everything.");
  await reply(lines.join("\n"));
}
