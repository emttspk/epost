# Registered business identity and duplicate files (EPOST-MO-005) — protected

## Business identity
- A business registers its name, address, city and contact number (WhatsApp, province, postal code optional). Notice shown at registration:
  "Your registered business name cannot be changed after registration. Changes to your address and contact details require administrator approval."
- The name never changes. Other details change only through "Request profile change"; the administrator sees current and proposed values and approves,
  or rejects with a reason. The customer is told by e-mail at the address they had.
- A new e-mail address is confirmed by a link sent to it; a business change then also needs approval.
- The server rewrites stored sender profiles and business details of a registered business to the registered values, on read and on write. Recipient
  details stay editable. History is not rewritten.
- Accounts that existed before EPOST-MO-005 are locked once they complete the registration in Settings.
- Not covered: the parties typed into a money transfer (M.O.B) are free text, and a person altering their own browser code can print other text.

## Duplicate files
- The account stores only the file name and a SHA-256 fingerprint with the batch id. The file is still read only in the browser.
- The same name (case and surrounding spaces ignored) or the same content is refused: "This file is already in your records." with "Open existing batch".
  A corrected file imports under a new name.
- A failed or cancelled import records nothing. If the batch exists neither on the device nor in the account, the same content may be read in again.
- Deleting a batch removes its record.
