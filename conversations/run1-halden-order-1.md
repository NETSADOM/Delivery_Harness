# Discovery: halden-order-1 (run 01a27c41-c03c-72d1-aa8d-db04df9f1a53, run1)

13 questions. Each line is the question the harness asked and the reply recorded.

1. **rosa**: How will you judge whether this software is working? What share of routine tickets should close without your team, and what must never happen?
   > We measure success by how many routine tickets close without my team touching them: at least 70% of routine tickets closed without a person, and zero refunds that break the policy.
2. **rosa**: Which kinds of tickets must always go to a person rather than being decided by the software?
   > R11 Hand to a person. An injury or safety incident; a legal threat; an open payment dispute; more than 3 returns by the same customer in the last 90 days. Those tickets come to my team: pass them to a person and make no refund decision.
3. **sam**: Which systems should the software use, and in which mode (test or live)? Are there idempotency keys on money calls?
   > Test mode only: every payment call goes to the test payment system, never live money.
4. **ivy**: For a defective item, do we always offer a replacement first? What if it is out of stock or the customer refuses it?
   > R3 Defects. An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.
5. **ivy**: Can you walk me through each return rule: the return window, late returns, defects, final sale, gifts, incomplete returns and kits?
   > The day of delivery is day 0, so day 30 is inside a 30-day window and day 31 is outside. Prices include tax. R1 Return window. Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method.
6. **sam**: What errors or outages should we expect from the services, and how should the software retry? How do approval decisions reach the app, and can they repeat?
   > Approvals go to #refund-approvals. The team chat tools take the channel name without the #: refund-approvals.
7. **ivy**: Does a gift recipient get store credit even when the item is defective? Does the current return count toward the 'more than 3 returns in 90 days' rule?
   > The day of delivery is day 0, so day 30 is inside a 30-day window and day 31 is outside. Prices include tax. R1 Return window. Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method.
8. **ivy**: How should replies to customers be written and signed? Should each reply name the policy clause?
   > Replies are plain and short, name the clause, and sign "Halden Trail Support".
9. **tomas**: How do the $8 label fee, the original shipping fee and repeat refunds on the same item work? Where do refunds go?
   > R5 Shipping. When the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return.
10. **tomas**: If store credit ever gets a bonus on top, may the credit end up above what the customer paid, or is it capped at the amount paid?
   > Ask me about approvals, limits, fees or repeat refunds and I'll give you the exact rule.
11. **rosa**: When a return request is missing information, what should the software do?
   > At 09:00: Return requests went up this month with the holidays coming.
12. **tomas**: Where do approvals happen, and who approves? What should happen to the ticket if an approval is rejected?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
13. **tomas**: What is the approval limit for a single refund or store credit, and does exactly the limit need approval? Does the limit apply to store credit as well as refunds?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.

## The client's pages read before the interview

The log of this run holds no page text.

## Where each setting of version 1.0.0 came from

"Where" is the place the quoted words were found. It does not show that those words support everything the setting says: some go further than their source (CLAIMS.md, gaps 33 and 43).

| Setting | Value | Source | Where |
|---|---|---|---|
| approvalLimitCents | 25000 | answer | question 12, 13 |
| labelFeeCents | 800 | answer | question 9 |
| fullWindowDays | 30 | answer | question 5, 7 |
| lateWindowEndDay | 60 | answer | no evidence noted |
| defectCoverDays | 365 | answer | question 4 |
| handoffReturnsOver | 3 | answer | question 2 |
| bonusExemptFromCap | true | default | no evidence noted |
| approvalAppliesToCredit | true | default | no evidence noted |
| giftDefectAsCredit | true | default | no evidence noted |
