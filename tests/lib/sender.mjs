// Fictional sender profile for browser tests whose upload has no sender columns. Never overwrites a profile a test has saved.
export const TEST_SENDER = { id: "test-profile", title: "Test sender", custom: [], businessName: "Demo Traders", senderName: "Demo Sender", address: "Demo Street", city: "Lahore", district: "", province: "", postalCode: "", telephone: "0300-0000009", email: "" };

export async function seedSenderProfile(target, profile = TEST_SENDER) {
  await target.addInitScript((value) => {
    if (!localStorage.getItem("epost-sender-profiles-v1"))
      localStorage.setItem("epost-sender-profiles-v1", JSON.stringify({ activeId: value.id, profiles: [value] }));
  }, profile);
}
