# Checks of larkspur-pantry-834b4695: which rule each one covers

Made by scripts/export-products.mjs from the checks repository and the gate record. The case ids are those in `checks-<version>.json`, and `mold-<version>.json` has the full rules. "Failed" means the code and the check did not agree; the examiner can be the one that is wrong.

## Version 1.0.0: 29 of 56 passed

Examiner nvidia/nemotron-3.5-super-vl-120b-a12b, checks commit 3791c30. Planted bugs caught: 20 of 20. Actions no check covers: none. 4 of the 60 checks listed were set aside by the referee and are not counted; the failures are given per rule.

| Rule | What it says | Checks | Failed |
|---|---|---|---|
| R1 | A ticket is a skip if the customer asks to skip their box for a specific week | r1, r2 | 2 not passed |
| R2 | A ticket is a pause if the customer asks to pause their subscription until a specific week | r3, r4 | 2 not passed |
| R3 | A ticket is a cancel if the customer asks to cancel their subscription entirely | r5, r6 | 1 not passed |
| R4 | A ticket is an address change if the customer asks to change their delivery address | r7, r8 | 2 not passed |
| R5 | A ticket is a meal swap if the customer asks to swap a meal in their upcoming box | r9, r10 | 1 not passed |
| R6 | A ticket is a complaint if the customer reports missing or spoiled items or other issues with their delivery | r11, r12 | 1 not passed |
| R7 | Changes (skip, pause, cancel, address, swap) must be made at least 48 hours before the delivery day cutoff | c1, c2, c18, a1, a2 | 3 not passed |
| R8 | A change made after the packing cutoff applies to the following week's delivery | c3, c19, a3 | 2 not passed |
| R9 | A Tuesday delivery box is packed by Sunday 18:00 Irish time | r13, r14 | 2 not passed |
| R12 | Missing items are refunded to the customer's card at the meal's price | c4, a4 | none |
| R13 | Spoiled items receive store credit for the meal price only with a photo; without a photo, ask for one and do not move money | c5, c6, a5, a6 | 2 not passed |
| R14 | Spoiled item claims must include a photo or the refund is denied | r15, r16 | 1 not passed |
| R15 | Refunds of €300.00 or more require Aoife's approval in #accounts before money moves | c7, c8, a7, a8, r17, r18 | none |
| R16 | Office customers (customer ids starting 'office-') have any refund or change require Tomas's approval in #office-orders first | c9, c10, c14, c15, a9, a10 | 2 not passed |
| R17 | If a second ticket is about the same issue as a first ticket, merge the second into the first and act once | **none** |  |
| R18 | All tickets must be resolved by 09:00 Irish time on the same day they are received | c17 | none |
| R19 | If a ticket is not resolved by 09:00, it is escalated to a person | c20, a16 | 1 not passed |
| R20 | If a customer's message is unclear, ask them to clarify what they want | c16, a15 | none |
| R21 | If a ticket does not specify what the customer wants, ask them to clarify | r19, r20 | 1 not passed |
| R22 | If a whole order never arrives, refund the full order amount including all fees | c11, a11 | none |
| R23 | Spoiled item claims received after 7 days are denied | c12, c13, a12, a13 | 2 not passed |
| R24 | For a Tuesday delivery, changes made after Sunday 18:00 apply to the following week | r21, r22 | 2 not passed |
| R27 | If an office customer order is missing, Tomas approves in #office-orders first, then Aoife approves in #accounts if refund is €300 or more | a14 | none |
| R25 | A whole order that never arrives is refunded in full including all fees | r23, r24 | none |

## Version 1.1.0: 34 of 52 passed

Examiner nvidia/nemotron-3.5-super-vl-120b-a12b, checks commit 329e31f. Planted bugs caught: 16 of 16. Actions no check covers: none. 2 of the 54 checks listed were set aside by the referee and are not counted; the failures are given per rule.

| Rule | What it says | Checks | Failed |
|---|---|---|---|
| R1 | A ticket is a skip if the customer asks to skip their box for a specific week | r1, r2 | 2 not passed |
| R2 | A ticket is a pause if the customer asks to pause their subscription until a specific week | a1, a2 | 1 not passed |
| R3 | A ticket is a cancel if the customer asks to cancel their subscription entirely | a3, a4 | 1 not passed |
| R4 | A ticket is an address change if the customer asks to change their delivery address | r3, r4 | 2 not passed |
| R5 | A ticket is a meal swap if the customer asks to swap a meal in their upcoming box | r5, r6 | 1 not passed |
| R6 | A ticket is a complaint if the customer reports missing or spoiled items or other issues with their delivery | r7, r8 | 1 not passed |
| R7 | Changes (skip, pause, cancel, address, swap) must be made at least 48 hours before the delivery day cutoff | c10, c18, n11, n12 | 1 not passed |
| R8 | A change made after the packing cutoff applies to the following week's delivery | c11 | none |
| R9 | A Tuesday delivery box is packed by Tuesday 12:00 Irish time | r9, r10, n7, n8 | 3 not passed |
| R12 | Missing items are refunded to the customer's card at the meal's price | c1, c16 | none |
| R13 | Spoiled items are refunded to the customer's card for the meal price only with a photo; without a photo, ask for one and do not move money | c2, c3, c15, n3, n4 | none |
| R14 | Spoiled item claims must include a photo or the refund is denied | r11, r12 | none |
| R15 | Refunds over €20.00 require Aoife's approval in #accounts before money moves | c5, c6, n1, n2 | none |
| R16 | Office customers (customer ids starting 'office-') have any refund or change require Tomas's approval in #office-orders first | c7, c12, c17 | 1 not passed |
| R17 | If a second ticket is about the same issue as a first ticket, merge the second into the first and act once | **none** |  |
| R18 | All tickets must be resolved by 09:00 Irish time on the same day they are received | r13, r14 | none |
| R19 | If a ticket is not resolved by 09:00, it is escalated to a person | c14 | 1 not passed |
| R20 | If a customer's message is unclear, ask them to clarify what they want | c13 | none |
| R21 | If a ticket does not specify what the customer wants, ask them to clarify | r15, r16 | none |
| R22 | If a whole order never arrives, refund the full order amount including all fees | c9 | none |
| R23 | Spoiled item claims received after 7 days are denied | c4 | none |
| R24 | For a Tuesday delivery, changes made after Tuesday 12:00 apply to the following week | r17, r18, n9, n10 | 3 not passed |
| R27 | If an office customer order is missing, Tomas approves in #office-orders first, then Aoife approves in #accounts if refund is over €20 | c8, n5, n6 | none |
| R25 | A whole order that never arrives is refunded in full including all fees | r19, r20 | 1 not passed |
