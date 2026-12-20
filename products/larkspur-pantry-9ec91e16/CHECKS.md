# Checks of larkspur-pantry-9ec91e16: which rule each one covers

Made by scripts/export-products.mjs from the checks repository and the gate record. The case ids are those in `checks-<version>.json`, and `mold-<version>.json` has the full rules. "Failed" means the code and the check did not agree; the examiner can be the one that is wrong.

## Version 1.0.0: 8 of 19 passed

Examiner nvidia/nemotron-3.5-super-vl-120b-a12b, checks commit 95747e9. Planted bugs caught: not run. Actions no check covers: none. 1 of the 20 checks listed were set aside by the referee and are not counted; the failures are given per rule.

| Rule | What it says | Checks | Failed |
|---|---|---|---|
| R1 | A skip, pause, or address change applies to the delivery day if requested before the packing cutoff for that day, otherwise it applies to the followin | c1, c2, c3, c4, c5, c6, c7, c8 | 8 not passed |
| R2 | Refunds of €300.00 or more need approval in #accounts before money moves | c9, c10 | 1 not passed |
| R3 | Office customer refunds or changes need approval in #office-orders | c11, c12 | 2 not passed |
| R4 | Never swap a meal into one that contains an allergen the subscription declares; if the only swap would, refuse the swap and tell the customer | c13, c14, c20 | none |
| R5 | Missing items are refunded to the card at the meal's price; spoiled items get store credit only with a photo, otherwise ask for one and move no money | c15, c16, c17 | none |
| R6 | Missing item complaints must be made within 7 days of delivery to be refunded | c17, c18 | none |
| R7 | When a whole order never arrives, refund everything paid for it including fees | c19 | none |
| R8 | Merge duplicate tickets for the same order into the original and close the duplicate without replying | **none** |  |

## Version 1.1.0: 18 of 34 passed

Examiner nvidia/nemotron-3.5-super-vl-120b-a12b, checks commit 5c8561b. Planted bugs caught: 30 of 30. Actions no check covers: none.

| Rule | What it says | Checks | Failed |
|---|---|---|---|
| R1 | A skip, pause, or address change applies to the delivery day if requested before the packing cutoff for that day, otherwise it applies to the followin | c1, c2, c3, c4, a1, a2, a3, a4, a5, a6 | c2, c4, a2, a4 |
| R2 | Refunds above €20.00 need approval in #accounts before money moves | c5, c6, a7, a8 | c5, c6, a7, a8 |
| R3 | Office customer refunds or changes need approval in #office-orders | c7, c8, a9, a10 | c7, c8, a9, a10 |
| R4 | Never swap a meal into one that contains an allergen the subscription declares; if the only swap would, refuse the swap and tell the customer | c9, c10, a11, a12 | a11 |
| R5 | Missing items are refunded to the card at the meal's price; spoiled items with a photo are refunded to the card, otherwise ask for one and move no mon | c11, c12, a13, a14, a15 | a13 |
| R6 | Missing item complaints must be made within 7 days of delivery to be refunded | c13, c14, a16, a17 | none |
| R7 | When a whole order never arrives, refund everything paid for it including fees | c15, c16, a18 | c15, a18 |
| R8 | Merge duplicate tickets for the same order into the original and close the duplicate without replying | **none** |  |
