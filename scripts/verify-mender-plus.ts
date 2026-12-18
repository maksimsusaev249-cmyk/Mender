import assert from 'node:assert/strict';
import { handleApiRequest } from '../server/apiRouter.js';
import { signRelaySyncToken, type ServerEnv } from '../server/firebaseAdminRest.js';
import { createMenderPlusStorage } from '../server/menderPlusRouter.js';

const TEST_ENV: ServerEnv = {
  AUTH_CHALLENGE_SECRET: 'test_secret_mender_plus_verification_32bytes_ok',
  ALLOWED_ORIGINS: 'http://localhost:3000',
};

async function callApi(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {
    Origin: 'http://localhost:3000',
  };
  if (options.token) {
    headers.Authorization = options.token.startsWith('Bearer ')
      ? options.token
      : `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`http://localhost:3000${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const res = await handleApiRequest(req, TEST_ENV);
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function run() {
  const g = globalThis as unknown as {
    __menderRelayDocs?: Map<string, { data: Record<string, any>; updatedAtMs: number }>;
  };
  g.__menderRelayDocs = new Map();

  const storage = createMenderPlusStorage(null);
  const secret = TEST_ENV.AUTH_CHALLENGE_SECRET!;

  const aliceUid = 'user_alice_mp';
  const bobUid = 'user_bob_mp';
  const carolUid = 'user_carol_mp';

  await storage.setDoc(`users/${aliceUid}`, {
    uid: aliceUid,
    displayName: 'Alice',
    username: 'alice_mp',
    avatarUrl: '',
    menderPlusStatus: 'free',
    menderPlusExpiresAtMs: 0,
    menderPlusTrialUsed: false,
    menderPlusSource: 'none',
    menderPlusBadgeStyle: 'gold',
    menderPlusShowBadge: true,
  });
  await storage.setDoc(`users_private/${aliceUid}`, { uid: aliceUid });

  await storage.setDoc(`users/${bobUid}`, {
    uid: bobUid,
    displayName: 'Bob',
    username: 'bob_mp',
    avatarUrl: '',
    menderPlusStatus: 'free',
    menderPlusExpiresAtMs: 0,
    menderPlusTrialUsed: false,
    menderPlusSource: 'none',
    menderPlusBadgeStyle: 'gold',
    menderPlusShowBadge: true,
  });
  await storage.setDoc(`users_private/${bobUid}`, { uid: bobUid });

  await storage.setDoc(`users/${carolUid}`, {
    uid: carolUid,
    displayName: 'Carol',
    username: 'carol_mp',
    avatarUrl: '',
    menderPlusStatus: 'free',
    menderPlusExpiresAtMs: 0,
    menderPlusTrialUsed: false,
    menderPlusSource: 'none',
    menderPlusBadgeStyle: 'gold',
    menderPlusShowBadge: true,
  });
  await storage.setDoc(`users_private/${carolUid}`, { uid: carolUid });

  const makeToken = async (uid: string) =>
    `relay.${await signRelaySyncToken(
      { v: 1, t: 'mender_relay_sync', uid, sid: `sid_${uid}`, exp: Date.now() + 3_600_000 },
      secret
    )}`;

  const aliceToken = await makeToken(aliceUid);
  const bobToken = await makeToken(bobUid);
  const carolToken = await makeToken(carolUid);

  // 1. Free defaults before trial: 1 reaction, 3 video stories/day
  let res = await callApi('/api/mender-plus/status', { token: aliceToken });
  assert.equal(res.status, 200);
  assert.equal(res.json.status.isActive, false);
  assert.equal(res.json.status.canClaimTrial, true);
  assert.equal(res.json.status.reactionLimit, 1);
  assert.equal(res.json.status.dailyVideoStoryLimit, 3);

  // 2. Reject invalid trial duration (e.g. 30 days), allow choosing 3 / 6 / 12 months (90 / 180 / 365 days) once
  const badTrial = await callApi('/api/mender-plus/trial/claim', {
    method: 'POST',
    token: aliceToken,
    body: { trialDays: 30 },
  });
  assert.equal(badTrial.status, 400);

  res = await callApi('/api/mender-plus/trial/claim', {
    method: 'POST',
    token: aliceToken,
    body: { trialDays: 180 },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.status.isActive, true);
  assert.equal(res.json.status.isTrial, true);
  assert.equal(res.json.status.trialUsed, true);
  assert.ok(res.json.status.daysLeft >= 179 && res.json.status.daysLeft <= 180);
  assert.equal(res.json.status.reactionLimit, 3);
  assert.equal(res.json.status.dailyVideoStoryLimit, 20);

  const secondTrial = await callApi('/api/mender-plus/trial/claim', {
    method: 'POST',
    token: aliceToken,
  });
  assert.equal(secondTrial.status, 409);

  // 3. Star badge customization succeeds for active subscriber & fails for free user
  res = await callApi('/api/mender-plus/badge', {
    method: 'POST',
    token: aliceToken,
    body: { badgeStyle: 'cosmic', showBadge: true },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.status.badgeStyle, 'cosmic');

  const bobBadgeBlocked = await callApi('/api/mender-plus/badge', {
    method: 'POST',
    token: bobToken,
    body: { badgeStyle: 'violet', showBadge: true },
  });
  assert.equal(bobBadgeBlocked.status, 403);

  // 4. Reactions limit enforced on /api/relay/batch: Bob (free) = 1, Alice (Mender+) = 3
  const chatId = 'chat_direct_mp_test';
  await storage.setDoc(`chats/${chatId}`, {
    chatId,
    type: 'direct',
    ownerId: aliceUid,
    peerUserId: bobUid,
    memberIds: [aliceUid, bobUid],
  });
  const msgPath = `chats/${chatId}/messages/msg_test_1`;
  await storage.setDoc(msgPath, {
    messageId: 'msg_test_1',
    chatId,
    senderId: aliceUid,
    type: 'text',
    content: 'Test reactions',
  });

  // Bob puts 1st reaction -> OK
  res = await callApi('/api/relay/batch', {
    method: 'POST',
    token: bobToken,
    body: {
      ops: [
        {
          op: 'update',
          path: msgPath,
          data: { reactions: { '❤️': [bobUid] } },
        },
      ],
    },
  });
  assert.equal(res.status, 200);

  // Bob tries 2nd distinct reaction -> rejected (403)
  res = await callApi('/api/relay/batch', {
    method: 'POST',
    token: bobToken,
    body: {
      ops: [
        {
          op: 'update',
          path: msgPath,
          data: { reactions: { '❤️': [bobUid], '🔥': [bobUid] } },
        },
      ],
    },
  });
  assert.equal(res.status, 403);

  // Alice puts 3 distinct reactions -> OK; 4th -> rejected (403)
  res = await callApi('/api/relay/batch', {
    method: 'POST',
    token: aliceToken,
    body: {
      ops: [
        {
          op: 'update',
          path: msgPath,
          data: {
            reactions: {
              '❤️': [bobUid, aliceUid],
              '🔥': [aliceUid],
              '👍': [aliceUid],
            },
          },
        },
      ],
    },
  });
  assert.equal(res.status, 200);

  res = await callApi('/api/relay/batch', {
    method: 'POST',
    token: aliceToken,
    body: {
      ops: [
        {
          op: 'update',
          path: msgPath,
          data: {
            reactions: {
              '❤️': [bobUid, aliceUid],
              '🔥': [aliceUid],
              '👍': [aliceUid],
              '🎉': [aliceUid],
            },
          },
        },
      ],
    },
  });
  assert.equal(res.status, 403);

  // 5. Video story daily limits: Bob (Free) 3/day, 4th blocked (429); Alice (Mender+) 20/day, 21st blocked (429)
  for (let i = 1; i <= 3; i++) {
    const r = await callApi('/api/mender-plus/stories/publish', {
      method: 'POST',
      token: bobToken,
      body: {
        ownerType: 'user',
        ownerId: bobUid,
        mediaType: 'video',
        mediaUrl: `https://example.com/bob_${i}.mp4`,
      },
    });
    assert.equal(r.status, 200, `Bob video #${i} should succeed`);
  }
  const bob4th = await callApi('/api/mender-plus/stories/publish', {
    method: 'POST',
    token: bobToken,
    body: {
      ownerType: 'user',
      ownerId: bobUid,
      mediaType: 'video',
      mediaUrl: 'https://example.com/bob_4.mp4',
    },
  });
  assert.equal(bob4th.status, 429);

  for (let i = 1; i <= 20; i++) {
    const r = await callApi('/api/mender-plus/stories/publish', {
      method: 'POST',
      token: aliceToken,
      body: {
        ownerType: 'user',
        ownerId: aliceUid,
        mediaType: 'video',
        mediaUrl: `https://example.com/alice_${i}.mp4`,
      },
    });
    assert.equal(r.status, 200, `Alice video #${i} should succeed`);
  }
  const alice21st = await callApi('/api/mender-plus/stories/publish', {
    method: 'POST',
    token: aliceToken,
    body: {
      ownerType: 'user',
      ownerId: aliceUid,
      mediaType: 'video',
      mediaUrl: 'https://example.com/alice_21.mp4',
    },
  });
  assert.equal(alice21st.status, 429);

  // 6. Channel & Community stories + ownership transfer checks
  const channelId = 'chat_channel_mp_test';
  await storage.setDoc(`chats/${channelId}`, {
    chatId: channelId,
    type: 'channel',
    name: 'Test Channel',
    ownerId: aliceUid,
    memberIds: [aliceUid, bobUid],
  });

  // Alice (owner with Mender+) publishes channel image story -> OK
  res = await callApi('/api/mender-plus/stories/publish', {
    method: 'POST',
    token: aliceToken,
    body: {
      ownerType: 'channel',
      ownerId: channelId,
      mediaType: 'image',
      mediaUrl: 'https://example.com/ch1.jpg',
      caption: 'Channel story 1',
    },
  });
  assert.equal(res.status, 200);
  const channelStoryId = res.json.story.storyId;

  // Transfer channel ownership to Bob (who has NO Mender+); old story remains, Bob cannot publish
  await storage.setDoc(`chats/${channelId}`, { ownerId: bobUid }, ['ownerId']);
  res = await callApi('/api/mender-plus/stories/publish', {
    method: 'POST',
    token: bobToken,
    body: {
      ownerType: 'channel',
      ownerId: channelId,
      mediaType: 'image',
      mediaUrl: 'https://example.com/ch2.jpg',
    },
  });
  assert.equal(res.status, 403);

  // Verify Bob did not inherit Alice's Mender+ and old channel story is still visible
  const bobStatusAfterTransfer = await callApi('/api/mender-plus/status', { token: bobToken });
  assert.equal(bobStatusAfterTransfer.json.status.isActive, false);
  const channelStoriesAfterTransfer = await callApi(
    `/api/mender-plus/stories/list?ownerType=channel&ownerId=${encodeURIComponent(channelId)}`,
    { token: bobToken }
  );
  assert.equal(channelStoriesAfterTransfer.status, 200);
  assert.ok(channelStoriesAfterTransfer.json.stories.some((s: any) => s.storyId === channelStoryId));

  // Community story by Alice (owner with Mender+)
  const communityId = 'comm_mp_test';
  await storage.setDoc(`communities/${communityId}`, {
    communityId,
    name: 'Test Community',
    ownerId: aliceUid,
  });
  res = await callApi('/api/mender-plus/stories/publish', {
    method: 'POST',
    token: aliceToken,
    body: {
      ownerType: 'community',
      ownerId: communityId,
      mediaType: 'image',
      mediaUrl: 'https://example.com/comm1.jpg',
    },
  });
  assert.equal(res.status, 200);

  // 7. Highlights create/edit/delete for Mender+ + preserved read-only when expired
  res = await callApi('/api/mender-plus/highlights/save', {
    method: 'POST',
    token: aliceToken,
    body: {
      ownerType: 'user',
      ownerId: aliceUid,
      title: 'Путешествия',
      coverUrl: 'https://example.com/cover.jpg',
      items: [{ itemId: 'i1', mediaType: 'image', mediaUrl: 'https://example.com/1.jpg' }],
    },
  });
  assert.equal(res.status, 200);
  const highlightId = res.json.highlight.highlightId;

  // Bob (free) cannot edit or create highlights
  res = await callApi('/api/mender-plus/highlights/save', {
    method: 'POST',
    token: bobToken,
    body: {
      ownerType: 'user',
      ownerId: bobUid,
      title: 'Blocked',
      items: [{ itemId: 'i2', mediaType: 'image', mediaUrl: 'https://example.com/2.jpg' }],
    },
  });
  assert.equal(res.status, 403);

  // Expire Alice's subscription manually -> status reverts to expired (free limits), highlight still readable, edit blocked!
  const pastMs = Date.now() - 10_000;
  await storage.setDoc(`users/${aliceUid}`, { menderPlusExpiresAtMs: pastMs }, ['menderPlusExpiresAtMs']);
  await storage.setDoc(`users_private/${aliceUid}`, { menderPlusExpiresAtMs: pastMs }, ['menderPlusExpiresAtMs']);

  const aliceExpiredStatus = await callApi('/api/mender-plus/status', { token: aliceToken });
  assert.equal(aliceExpiredStatus.json.status.isActive, false);
  assert.equal(aliceExpiredStatus.json.status.status, 'expired');
  assert.equal(aliceExpiredStatus.json.status.reactionLimit, 1);
  assert.equal(aliceExpiredStatus.json.status.dailyVideoStoryLimit, 3);

  const highlightsViewWhenExpired = await callApi(
    `/api/mender-plus/highlights/list?ownerType=user&ownerId=${encodeURIComponent(aliceUid)}`,
    { token: bobToken }
  );
  assert.equal(highlightsViewWhenExpired.status, 200);
  assert.ok(highlightsViewWhenExpired.json.highlights.some((h: any) => h.highlightId === highlightId));

  const editHighlightWhenExpired = await callApi('/api/mender-plus/highlights/save', {
    method: 'POST',
    token: aliceToken,
    body: {
      highlightId,
      ownerType: 'user',
      ownerId: aliceUid,
      title: 'Updated after expiry',
      items: [{ itemId: 'i1', mediaType: 'image', mediaUrl: 'https://example.com/1.jpg' }],
    },
  });
  assert.equal(editHighlightWhenExpired.status, 403);

  // 8. DM Gifts (7, 30, 90 days) -> Alice gifts Carol 7 days, Carol claims -> active for 7 days
  await storage.setDoc('chats/chat_alice_carol', {
    chatId: 'chat_alice_carol',
    type: 'direct',
    ownerId: aliceUid,
    peerUserId: carolUid,
    memberIds: [aliceUid, carolUid],
  });
  res = await callApi('/api/mender-plus/gifts/send', {
    method: 'POST',
    token: aliceToken,
    body: { chatId: 'chat_alice_carol', recipientId: carolUid, durationDays: 7 },
  });
  assert.equal(res.status, 200);
  const giftId = res.json.gift.giftId;

  // Alice (sender) cannot claim own gift
  const selfClaim = await callApi('/api/mender-plus/gifts/claim', {
    method: 'POST',
    token: aliceToken,
    body: { giftId },
  });
  assert.equal(selfClaim.status, 403);

  // Carol (recipient) claims gift
  const carolClaim = await callApi('/api/mender-plus/gifts/claim', {
    method: 'POST',
    token: carolToken,
    body: { giftId },
  });
  assert.equal(carolClaim.status, 200);
  assert.equal(carolClaim.json.status.isActive, true);
  assert.equal(carolClaim.json.status.source, 'gift');
  assert.ok(carolClaim.json.status.daysLeft >= 6 && carolClaim.json.status.daysLeft <= 7);

  // 9. Giveaways in Groups/Channels (CSPRNG server winner selection)
  const groupId = 'chat_group_giveaway_mp';
  await storage.setDoc(`chats/${groupId}`, {
    chatId: groupId,
    type: 'group',
    name: 'Mender Giveaway Group',
    ownerId: aliceUid,
    memberIds: [aliceUid, bobUid, carolUid],
  });
  await storage.setDoc(`chats/${groupId}/members/${bobUid}`, {
    userId: bobUid,
    role: 'member',
  });

  res = await callApi('/api/mender-plus/giveaways/create', {
    method: 'POST',
    token: aliceToken,
    body: { chatId: groupId, winnersCount: 1, durationDays: 30 },
  });
  assert.equal(res.status, 200);
  const giveawayId = res.json.giveaway.giveawayId;

  // Bob joins giveaway
  res = await callApi('/api/mender-plus/giveaways/join', {
    method: 'POST',
    token: bobToken,
    body: { giveawayId },
  });
  assert.equal(res.status, 200);

  // Only admin/owner can draw; Bob (member) blocked
  const bobDraw = await callApi('/api/mender-plus/giveaways/draw', {
    method: 'POST',
    token: bobToken,
    body: { giveawayId },
  });
  assert.equal(bobDraw.status, 403);

  // Alice draws winner -> Bob wins and receives 30 days Mender+
  res = await callApi('/api/mender-plus/giveaways/draw', {
    method: 'POST',
    token: aliceToken,
    body: { giveawayId },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.giveaway.winnerIds, [bobUid]);

  const bobAfterWin = await callApi('/api/mender-plus/status', { token: bobToken });
  assert.equal(bobAfterWin.json.status.isActive, true);
  assert.equal(bobAfterWin.json.status.source, 'giveaway');
  assert.ok(bobAfterWin.json.status.daysLeft >= 29);

  // 10. Billing checkout reports honest unconfigured state without real provider keys
  const billingCfg = await callApi('/api/mender-plus/billing/config', { token: aliceToken });
  assert.equal(billingCfg.status, 200);
  assert.equal(billingCfg.json.billing.stripeConfigured, false);
  assert.equal(billingCfg.json.billing.yookassaConfigured, false);

  const checkoutAttempt = await callApi('/api/mender-plus/billing/checkout', {
    method: 'POST',
    token: aliceToken,
    body: { provider: 'stripe', planDays: 180 },
  });
  assert.equal(checkoutAttempt.status, 503);
  assert.equal(checkoutAttempt.json.configured, false);

  console.log('✅ All 10 Mender+ verification flows passed!');
}

run().catch((err) => {
  console.error('❌ Mender+ verification failed:', err);
  process.exit(1);
});
