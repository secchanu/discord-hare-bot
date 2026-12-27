import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiRequest } from "../../testing/discord/server";
import { createWorld, type World } from "../../testing/world";

let world: World;

beforeEach(async () => {
	world = await createWorld();
});

afterEach(() => {
	world.dispose();
});

/**
 * 最初のメンバーがブースターのルームを作る
 */
async function setupBoosterRoom(...names: string[]) {
	const setup = await world.setupRoom(...names);
	setup.members[0].boost();
	return setup;
}

describe("実行条件", () => {
	it("ルーム外から実行した場合は実行者にだけエラーを返す", async () => {
		const { members } = await world.setupRoom("alice");

		const run = await members[0].run("room lock", world.generalChannel);

		expect(run.publicMessages).toEqual([]);
		expect(run.privateMessages).toEqual(["このコマンドはルーム内でのみ使用できます"]);
	});

	it("イベントのルームはロックできない", async () => {
		await world.createScheduledEvent("大会", world.readyChannel);
		const room = world.findRoom("大会");
		if (!room) throw new Error("イベントのルームが作られていません");
		const alice = world.addMember("alice");
		alice.boost();
		await alice.joinVoice(room.voiceChannel);

		const run = await alice.run("room lock", room.textChannel);

		expect(run.publicMessages).toEqual([]);
		expect(run.privateMessages).toEqual([
			"イベントのルームでは使えません\nイベントに「興味あり」を付けた人には専用チャットが見えます",
		]);
		expect(world.addMember("bob").canConnect(room.voiceChannel)).toBe(true);
	});

	it("ブースターでないメンバーはロックできない", async () => {
		const { room, members } = await world.setupRoom("alice");

		const run = await members[0].run("room lock", room.textChannel);

		expect(run.publicMessages).toEqual([]);
		expect(run.privateMessages).toEqual([
			"ルームをロックできるのは、サーバーをブーストしている人だけです",
		]);
		expect(world.addMember("bob").canConnect(room.voiceChannel)).toBe(true);
	});

	it("サーバーのオーナーは、ブースターでなくてもロックできる", async () => {
		const { room, members } = await world.setupRoom("alice");
		world.server.transferOwnership(members[0].id);

		await members[0].run("room lock", room.textChannel);

		expect(world.addMember("bob").canConnect(room.voiceChannel)).toBe(false);
	});
});

describe("ロック", () => {
	it("ロックすると、ルームに入ったことのあるメンバーだけがすべてのボイスチャンネルに入れる", async () => {
		const { room, members } = await setupBoosterRoom("alice", "bob");
		const [alice, bob] = members;
		await alice.run("room vc", room.textChannel, { number: 1 });
		await bob.leaveVoice();

		await alice.run("room lock", room.textChannel);

		const carol = world.addMember("carol");
		for (const channel of room.voiceChannels) {
			expect([alice, bob, carol].map((member) => member.canConnect(channel))).toEqual([
				true,
				true,
				false,
			]);
		}
	});

	it("ロック中に増やした追加ボイスチャンネルにも、ルームのメンバーだけが入れる", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		const [alice] = members;
		await alice.run("room lock", room.textChannel);

		await alice.run("room vc", room.textChannel, { number: 1 });

		const [channel] = room.additionalVoiceChannels;
		expect(alice.canConnect(channel)).toBe(true);
		expect(world.addMember("bob").canConnect(channel)).toBe(false);
	});

	it("追加ボイスチャンネルの作成中にロックしても、そのボイスチャンネルに反映する", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		const [alice] = members;
		const release = world.server.hold(apiRequest("POST", /\/channels$/));
		await alice.run("room vc", room.textChannel, { number: 1 });
		await alice.run("room lock", room.textChannel);

		release();
		await world.settle();

		expect(world.addMember("bob").canConnect(room.additionalVoiceChannels[0])).toBe(false);
	});

	it("ロック中に移動させられて入ったメンバーは、抜けても入り直せる", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		await members[0].run("room lock", room.textChannel);
		const bob = world.addMember("bob");
		await bob.joinVoice(room.voiceChannel);

		await bob.leaveVoice();

		expect(bob.canConnect(room.voiceChannel)).toBe(true);
	});

	it("ロック中に専用チャットを同期すると、ルームにいないメンバーは入れなくなる", async () => {
		const { room, members } = await setupBoosterRoom("alice", "bob");
		const [alice, bob] = members;
		await bob.leaveVoice();
		await alice.run("room lock", room.textChannel);

		await alice.run("room sync", room.textChannel);

		expect(alice.canConnect(room.voiceChannel)).toBe(true);
		expect(bob.canConnect(room.voiceChannel)).toBe(false);
	});

	it("再起動後もロックは続く", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		await members[0].run("room lock", room.textChannel);

		await world.restartBot();
		await members[0].run("room vc", room.textChannel, { number: 1 });

		const bob = world.addMember("bob");
		expect(room.voiceChannels.map((channel) => bob.canConnect(channel))).toEqual([false, false]);
	});

	it("ロック中のルームも、全員が抜けると削除する", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		await members[0].run("room lock", room.textChannel);

		await members[0].leaveVoice();

		expect(room.exists).toBe(false);
	});

	it("失敗した場合は実行者にだけ伝える", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		world.server.fail(apiRequest("PATCH", new RegExp(`^/channels/${room.voiceChannel.id}$`)));

		const run = await members[0].run("room lock", room.textChannel);

		expect(run.publicMessages).toEqual([]);
		expect(run.privateMessages).toEqual([
			"ロックの変更中にエラーが発生しました\nもう一度コマンドを実行してください",
		]);
	});

	it("失敗しても、もう一度実行すればロックできる", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		const recover = world.server.fail(
			apiRequest("PATCH", new RegExp(`^/channels/${room.voiceChannel.id}$`)),
		);
		await members[0].run("room lock", room.textChannel);
		recover();

		await members[0].run("room lock", room.textChannel);

		expect(world.addMember("bob").canConnect(room.voiceChannel)).toBe(false);
	});
});

describe("ロックの解除", () => {
	it("解除すると、誰でもすべてのボイスチャンネルに入れる", async () => {
		const { room, members } = await setupBoosterRoom("alice");
		await members[0].run("room vc", room.textChannel, { number: 1 });
		await members[0].run("room lock", room.textChannel);

		await members[0].run("room unlock", room.textChannel);

		const bob = world.addMember("bob");
		expect(room.voiceChannels.map((channel) => bob.canConnect(channel))).toEqual([true, true]);
	});

	it("ブースターでないメンバーも解除できる", async () => {
		const { room, members } = await setupBoosterRoom("alice", "bob");
		await members[0].run("room lock", room.textChannel);

		await members[1].run("room unlock", room.textChannel);

		expect(world.addMember("carol").canConnect(room.voiceChannel)).toBe(true);
	});
});
