import assert from "node:assert/strict";
import test from "node:test";
import { sendAdminEmailBatch } from "./emailService.js";

function createFakeFirestore() {
  const records = new Map();
  let nextId = 0;
  return {
    collection(name) {
      assert.equal(name, "emailLogs");
      return {
        doc() {
          const id = `email-${++nextId}`;
          return {
            id,
            async update(value) {
              if (!records.has(id)) throw new Error("Email log does not exist.");
              records.set(id, { ...records.get(id), ...value });
            },
          };
        },
      };
    },
    batch() {
      const entries = [];
      return {
        create(reference, value) {
          entries.push([reference.id, value]);
        },
        async commit() {
          for (const [id, value] of entries) records.set(id, value);
        },
      };
    },
    records,
  };
}

test("admin email campaigns send in batches of at most 100 and log every result", async () => {
  const db = createFakeFirestore();
  const batchSizes = [];
  const delivery = await sendAdminEmailBatch(db, {
    recipients: Array.from({ length: 101 }, (_, index) => ({
      uid: `user-${index}`,
      email: `user-${index}@example.com`,
    })),
    subject: "Update",
    html: "<p>Update</p>",
    text: "Update",
    triggeredByUid: "admin-1",
    resendClient: {
      batch: {
        async send(messages, options) {
          batchSizes.push(messages.length);
          assert.equal(options.batchValidation, "permissive");
          assert.ok(messages.every((message) => typeof message.to === "string"));
          assert.ok(messages.every((message) => !("cc" in message) && !("bcc" in message)));
          return {
            data: { data: messages.map((_, index) => ({ id: `provider-${batchSizes.length}-${index}` })), errors: [] },
            error: null,
          };
        },
      },
    },
  });

  assert.deepEqual(batchSizes, [100, 1]);
  assert.equal(delivery.sent, 101);
  assert.equal(delivery.failed, 0);
  assert.ok(delivery.campaignId);
  assert.equal(db.records.size, 101);
  assert.ok([...db.records.values()].every((entry) =>
    entry.status === "sent" &&
    entry.workflow === "admin_campaign" &&
    entry.campaignId === delivery.campaignId &&
    entry.triggeredByUid === "admin-1"
  ));
});

test("admin email campaigns log recipient-specific batch validation failures", async () => {
  const db = createFakeFirestore();
  const delivery = await sendAdminEmailBatch(db, {
    recipients: [
      { uid: "user-1", email: "one@example.com" },
      { uid: "user-2", email: "two@example.com" },
      { uid: "user-3", email: "three@example.com" },
    ],
    subject: "Update",
    html: "<p>Update</p>",
    text: "Update",
    resendClient: {
      batch: {
        async send() {
          return {
            data: {
              data: [{ id: "provider-1" }, { id: "provider-3" }],
              errors: [{ index: 1, message: "Invalid recipient address." }],
            },
            error: null,
          };
        },
      },
    },
  });

  const logs = [...db.records.values()];
  assert.equal(delivery.sent, 2);
  assert.equal(delivery.failed, 1);
  assert.equal(logs.find((entry) => entry.userId === "user-2").status, "failed");
  assert.equal(logs.find((entry) => entry.userId === "user-2").error, "Invalid recipient address.");
  assert.equal(logs.find((entry) => entry.userId === "user-3").providerMessageId, "provider-3");
});
