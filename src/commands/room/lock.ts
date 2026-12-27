import type { AppContext } from "../../bot/context";
import { EVENT_ROOM_MESSAGE, ROOM_ONLY_MESSAGE, replyError } from "../helpers";
import { getRoomFromTextChannel } from "../helpers/room";
import type { GuildCommandInteraction } from "../types";

/**
 * /room lock・/room unlock サブコマンド
 * ルームのボイスチャンネルに入れるメンバーを、専用チャットが見えるメンバーに限るか切り替える
 */
export async function handleLock(
	interaction: GuildCommandInteraction,
	ctx: AppContext,
	locked: boolean,
): Promise<void> {
	const room = getRoomFromTextChannel(interaction, ctx.roomManager);
	if (!room) {
		await replyError(interaction, ROOM_ONLY_MESSAGE);
		return;
	}
	const { member, guild } = interaction;
	// 誰でも入れるルームが減りすぎないよう、ロックだけをブースターとオーナーに限る
	if (locked && !member.premiumSince && member.id !== guild.ownerId) {
		await replyError(interaction, "ルームをロックできるのは、サーバーをブーストしている人だけです");
		return;
	}
	if (room.reserved) {
		await replyError(interaction, EVENT_ROOM_MESSAGE);
		return;
	}

	await interaction.deferReply();

	try {
		await room.setLocked(locked);
		await interaction.editReply(
			locked
				? "ルームをロックしました\n専用チャットが見えるメンバーだけがVCに入れます\nほかのメンバーは `/room invite` で招待できます"
				: "ルームのロックを解除しました",
		);
	} catch (error) {
		console.error("[room lock] Failed to change lock:", error);
		await replyError(
			interaction,
			"ロックの変更中にエラーが発生しました\nもう一度コマンドを実行してください",
		);
	}
}
