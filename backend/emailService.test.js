import assert from "node:assert/strict";
import test from "node:test";
import {
  accessRequestAdminEmail,
  registrationAdminEmail,
  sendAdminEmailBatch,
  subscriptionPaymentAdminEmail,
} from "./emailService.js";

function createFakeDb() {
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
  const db = createFakeDb();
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
  const db = createFakeDb();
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

test("admin email templates include clickable WhatsApp contact links", () => {
  const registration = registrationAdminEmail({
    displayName: "Trader <One>",
    email: "trader@example.com",
    createdAt: "2026-12-21T10:00:00.000Z",
    whatsappNumber: "+250 788 123 456",
  });
  assert.match(registration.text, /WhatsApp: \+250788123456/);
  assert.match(registration.text, /https:\/\/wa\.me\/250788123456/);
  assert.match(registration.html, /href="https:\/\/wa\.me\/250788123456"/);
  assert.match(registration.html, /&lt;One&gt;/);

  const access = accessRequestAdminEmail({
    displayName: "Trader One",
    email: "trader@example.com",
    whatsappNumber: "+250788123456",
    createdAt: "2026-12-21T10:00:00.000Z",
    requestedAt: "2026-12-21T10:05:00.000Z",
  });
  assert.equal(access.subject, "New Smart-Korafx access request - Trader One");
  assert.match(access.html, /href="https:\/\/wa\.me\/250788123456"/);
  assert.match(access.html, /Chat on WhatsApp/);
  assert.match(access.text, /WhatsApp: \+250788123456/);
  assert.match(access.text, /Access requested: .*2026/);
  assert.match(access.text, /Chat on WhatsApp: https:\/\/wa\.me\/250788123456/);

  const accessWithoutNumber = accessRequestAdminEmail({
    displayName: "Trader Two",
    email: "trader2@example.com",
    whatsappNumber: "",
    createdAt: "2026-12-21T10:00:00.000Z",
    requestedAt: "2026-12-21T10:05:00.000Z",
  });
  assert.match(accessWithoutNumber.text, /WhatsApp: Not provided/);
  assert.match(accessWithoutNumber.html, /Open Smart-Korafx/);
});

test("subscription payment admin emails include plan, amount, reference, and WhatsApp details", () => {
  const manual = subscriptionPaymentAdminEmail({
    displayName: "Trader One",
    email: "trader@example.com",
    whatsappNumber: "+250788123456",
    planName: "1-Month Standard",
    planDurationDays: 30,
    amountUsd: 19.99,
    amountEntered: 29600,
    currency: "RWF",
    paymentMethodLabel: "MTN MoMo",
    reference: "MOMO-123",
    paymentId: "pay-1",
    createdAt: "2026-12-21T10:00:00.000Z",
  });
  assert.equal(manual.subject, "New Smart-Korafx payment submission - Trader One");
  assert.match(manual.text, /Plan: 1-Month Standard \(30 days\)/);
  assert.match(manual.text, /Plan price: \$19\.99/);
  assert.match(manual.text, /Amount submitted: 29600 RWF/);
  assert.match(manual.text, /Reference \/ TX ID: MOMO-123/);
  assert.match(manual.text, /WhatsApp: \+250788123456/);
  assert.match(manual.text, /WhatsApp chat: https:\/\/wa\.me\/250788123456/);
  assert.match(manual.text, /Status: Pending admin review/);
  assert.match(manual.html, /href="https:\/\/wa\.me\/250788123456"/);
  assert.match(manual.html, /does not activate access automatically/);
});
