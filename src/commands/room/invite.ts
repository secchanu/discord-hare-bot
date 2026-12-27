import { MessageFlags } from "discord.js";
import type { AppContext } from "../../bot/context";
import { EVENT_ROOM_MESSAGE, ROOM_ONLY_MESSAGE, replyError } from "../helpers";
import { getRoomFromTextChannel } from "../helpers/room";
import type { GuildCommandInteraction } from "../types";

/**
 * /room invite サブコマンド
 * メンバーに専用チャットを見せて知らせ、ロック中のボイスチャンネルにも入れるようにする
 */
export async function handleInvite(
	interaction: GuildCommandInteraction,
	ctx: AppContext,
): Promise<void> {
	const room = getRoomFromTextChannel(interaction, ctx.roomManager);
	if (!room) {
		await replyError(interaction, ROOM_ONLY_MESSAGE);
		return;
	}
	if (room.reserved) {
		await replyError(interaction, EVENT_ROOM_MESSAGE);
		return;
	}

	const member = interaction.options.getMember("member");
	if (!member) {
		await replyError(interaction, "サーバーにいないユーザーは招待できません");
		return;
	}

	await interaction.deferReply({ flags: MessageFlags.Ephemeral });

	try {
		await room.invite(member.id);
		// チャンネルが見えない相手には通知が届かないため、見えるようにしてからメンションする
		// 応答の編集では通知されないため、新しいメッセージとして送る
		await room.textChannel?.send({
			content: `${member} ${interaction.member.displayName}さんがルームに招待しました\n${room.voiceChannel ?? ""}`,
			allowedMentions: { users: [member.id] },
		});
		await interaction.editReply("招待しました");
	} catch (error) {
		console.error("[room invite] Failed to invite member:", error);
		await replyError(interaction, "招待中にエラーが発生しました");
	}
}
