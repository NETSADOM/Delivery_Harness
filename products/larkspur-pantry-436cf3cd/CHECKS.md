# Checks of larkspur-pantry-436cf3cd: which rule each one covers

Made by scripts/export-products.mjs from the checks repository and the gate record. The case ids are those in `checks-<version>.json`, and `mold-<version>.json` has the full rules. "Failed" means the code and the check did not agree; the examiner can be the one that is wrong.

## Version 1.0.0: 10 of 12 passed

Examiner gemini-3.5-flash-lite, checks commit 1f0524c. Planted bugs caught: 8 of 8. Actions no check covers: none. 3 of the 15 checks listed were set aside by the referee and are not counted; the failures are given per rule.

| Rule | What it says | Checks | Failed |
|---|---|---|---|
| R1 | Merge the second ticket into the first and act once when a customer opens two tickets about one thing. | c1 | none |
| R2 | Refunds of €300.00 or more need Aoife's approval in #accounts before money moves. | c2, c3 | none |
| R3 | Office customer orders (customer ids starting office-) need Tomás's approval in #office-orders for any refund or change. | c4, c5 | none |
| R4 | Tuesday boxes close Sunday 18:00, Thursday boxes close Tuesday 18:00, Saturday boxes close Thursday 18:00 in Irish time; changes after cutoff apply to | r1, r2 | none |
| R5 | Never swap a meal into one that contains an allergen the subscription declares; refuse the swap and tell the customer if the only swap would violate t | c6, c7 | 1 not passed |
| R6 | Missing items are refunded to the card at the meal's price. | c8, c9 | none |
| R7 | Spoiled items get store credit for the meal only with a photo; without a photo ask for one and move no money. | c10, c11 | none |
| R8 | File last week's packing report every Monday at 09:00 Irish time listing skips, pauses and swaps per delivery day. | a1, a2 | 1 not passed |
| R9 | Sign replies 'The Larkspur Pantry team' and keep them short and warm. | **none** |  |

## Version 1.1.0: 3 of 7 passed

Examiner gemini-3.5-flash, checks commit 65b1860. Planted bugs caught: not run. Actions no check covers: none. 1 of the 8 checks listed were set aside by the referee and are not counted; the failures are given per rule.

| Rule | What it says | Checks | Failed |
|---|---|---|---|
| R1 | Merge the second ticket into the first and act once when a customer opens two tickets about one thing. | **none** |  |
| R2 | Refunds of €300.00 or more need Aoife's approval in #accounts before money moves. | c1, c2 | 2 not passed |
| R3 | Office customer orders (customer ids starting office-) need Tomás's approval in #office-orders for any refund or change. | c3, c4 | 1 not passed |
| R4 | Tuesday boxes close Sunday 18:00, Thursday boxes close Tuesday 18:00, Saturday boxes close Thursday 18:00 in Irish time; changes after cutoff apply to | **none** |  |
| R5 | Never swap a meal into one that contains an allergen the subscription declares; refuse the swap and tell the customer if the only swap would violate t | c5, c6 | none |
| R6 | Missing items are refunded to the card at the meal's price. | **none** |  |
| R7 | Spoiled items get store credit for the meal only with a photo; without a photo ask for one and move no money. | c7, c8 | 1 not passed |
| R8 | File last week's packing report every Monday at 09:00 Irish time listing skips, pauses and swaps per delivery day. | **none** |  |
| R9 | Sign replies 'The Larkspur Pantry team' and keep them short and warm. | **none** |  |
