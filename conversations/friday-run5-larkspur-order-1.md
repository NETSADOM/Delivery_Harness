# Discovery: larkspur-order-1 (run 01a29180-ece5-7572-bf92-6b859ec91e16, friday-run5)

22 questions. Each line is the question the harness asked and the reply recorded.

1. **roisin**: What needs your approval before it happens?
   > We want every customer sorted the same day. Ask me about anything specific.
2. **tomas**: What needs your approval before it happens?
   > I look after our office customers. What would you like to know?
3. **declan**: What needs your approval before it happens?
   > Ask me about the kitchen, cutoffs or what goes in a box.
4. **declan**: What does your team always do in this work that is not written down anywhere?
   > Ask me about the kitchen, cutoffs or what goes in a box.
5. **aoife**: Does anything need a person's approval before it happens, above what amount, and who approves it where?
   > Refunds of €300.00 or more need my approval in #accounts before money moves.
6. **roisin**: What decides whether a customer can skip a box?
   > Most tickets are skips, pauses and address changes; a few are complaints.
7. **roisin**: What decides whether a customer can cancel a box?
   > We want every customer sorted the same day. Ask me about anything specific.
8. **roisin**: What decides whether a customer can change an address?
   > Most tickets are skips, pauses and address changes; a few are complaints.
9. **roisin**: What decides whether a customer can pause a box?
   > Most tickets are skips, pauses and address changes; a few are complaints.
10. **declan**: What happens when a box has a meal with a customer's allergen?
   > Never swap a meal into one that contains an allergen the subscription declares. If the only swap would, refuse the swap and tell the customer.
11. **roisin**: What decides whether a customer can swap a meal?
   > We want every customer sorted the same day. Ask me about anything specific.
12. **declan**: What is the packing cutoff for a delivery day?
   > Each delivery day has a packing cutoff in Irish time: Tuesday boxes close Sunday 18:00, Thursday boxes Tuesday 18:00, Saturday boxes Thursday 18:00. A change after the cutoff applies to the following week. The 'Changing your box' page saying 48 hours is out of date.
13. **roisin**: What decides whether a spoiled item is refunded?
   > We want every customer sorted the same day. Ask me about anything specific.
14. **roisin**: What decides whether a missing item is refunded?
   > We want every customer sorted the same day. Ask me about anything specific.
15. **declan**: What are the rules for kitchen? What is allowed, until when, and who approves or must be told?
   > Ask me about the kitchen, cutoffs or what goes in a box.
16. **aoife**: A customer paid €320 for a box that never arrived on 10 June: does the €12 delivery fee get refunded too, and do you approve it in #accounts?
   > Refunds of €300.00 or more need my approval in #accounts before money moves.
17. **roisin**: A customer asks on Monday 08:00 Irish time to skip a Tuesday box: is that before the Sunday 18:00 packing cutoff, and does the skip apply to Tuesday or next week?
   > At 09:00: Sunday evenings bring the most tickets, mostly about Monday deliveries and subscriptions.
18. **declan**: A customer declares a peanut allergy and the only available swap for Tuesday contains peanuts: do we refuse the swap and tell the customer, or leave the original meal?
   > Never swap a meal into one that contains an allergen the subscription declares. If the only swap would, refuse the swap and tell the customer.
19. **roisin**: A customer reports a missing item on day 8 after delivery: is it refunded to the card, or is the 7-day window strict?
   > We want every customer sorted the same day. Ask me about anything specific.
20. **tomas**: An office customer changes their delivery address on Monday: is it applied directly without review, and does anyone need to be told?
   > Office customers (customer ids starting office-) are mine: any refund or change on an office order needs my approval in #office-orders first.
21. **roisin**: Two tickets arrive for the same missing-item order: do we merge the duplicate into the original and not reply on it, even if the customer expects an answer?
   > Customers often complain twice about the same box. Merge the second ticket into the first and act once.
22. **aoife**: A refund of exactly €300.00 is requested: does it need your approval in #accounts before money moves, or only amounts above €300.00?
   > Missing items are refunded to the card at the meal's price. Spoiled items get store credit for the meal, and only with a photo; without a photo ask for one and move no money.

## The client's pages read before the interview

**Allergens** (updated 2026-02-01)

> Tell us your allergens in your account; we never pack a meal containing one of them.

**Changing your box** (updated 2025-09-14)

> You can skip, pause or change your box up to 48 hours before your delivery day. Missing or damaged items are refunded to your card; contact us within 7 days.

## Where each rule of version 1.0.0 came from

"Where" is the place the quoted words were found. It does not show that those words support everything the rule says: some go further than their source (CLAIMS.md, gap 33).

| Rule | What it says | Source | Where |
|---|---|---|---|
| R1 | A skip, pause, or address change applies to the delivery day if requested before the packing cutoff for that day, otherwise it applies to the following week | declan | question 12 |
| R2 | Refunds of €300.00 or more need approval in #accounts before money moves | aoife | question 5, 16 |
| R3 | Office customer refunds or changes need approval in #office-orders | tomas | question 20 |
| R4 | Never swap a meal into one that contains an allergen the subscription declares; if the only swap would, refuse the swap and tell the customer | declan | question 10, 18 |
| R5 | Missing items are refunded to the card at the meal's price; spoiled items get store credit only with a photo, otherwise ask for one and move no money | aoife | question 22 |
| R6 | Missing item complaints must be made within 7 days of delivery to be refunded | policy page | the pages above |
| R7 | When a whole order never arrives, refund everything paid for it including fees | nobody: a default | Default for complete order non-delivery |
| R8 | Merge duplicate tickets for the same order into the original and close the duplicate without replying | roisin | question 21 |
