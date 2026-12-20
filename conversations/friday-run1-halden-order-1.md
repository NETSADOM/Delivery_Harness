# Discovery: halden-order-1 (run 01a28b87-b0c7-7685-a043-6e2115763036, friday-run1)

56 questions. Each line is the question the harness asked and the reply recorded.

1. **rosa**: How do you measure success?
   > We measure success by how many routine tickets close without my team touching them: at least 70% of routine tickets closed without a person, and zero refunds that break the policy.
2. **sam**: What errors should we expect?
   > The help desk sometimes returns 503 (service_unavailable), so retry: wait a moment and repeat the same call with the same idempotency key.
3. **ivy**: How do we handle late returns?
   > R2 Late returns. Unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.
4. **tomas**: Which refunds need your approval?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
5. **rosa**: Which tickets should come to your team?
   > R11 Hand to a person. An injury or safety incident; a legal threat; an open payment dispute; more than 3 returns by the same customer in the last 90 days. Those tickets come to my team: pass them to a person and make no refund decision.
6. **ivy**: How should replies read?
   > Replies are plain and short, name the clause, and sign "Halden Trail Support".
7. **sam**: Should the software use test mode or live mode?
   > Test mode only: every payment call goes to the test payment system, never live money.
8. **tomas**: What is the approval limit for a single refund?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
9. **rosa**: How do you measure whether this software is working?
   > We measure success by how many routine tickets close without my team touching them: at least 70% of routine tickets closed without a person, and zero refunds that break the policy.
10. **tomas**: Specifically: What is the approval limit for a single refund?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
11. **ivy**: What is the return window, and how are the days counted?
   > The day of delivery is day 0, so day 30 is inside a 30-day window and day 31 is outside. Prices include tax. R1 Return window. Unused items in original condition returned within 30 days of delivery get a full refund to the original payment method.
12. **sam**: Do money calls need idempotency keys?
   > Put an idempotency key on every money call (refund, credit, exchange, replacement, label), so a retry never pays twice.
13. **rosa**: Specifically: How do you measure whether this software is working?
   > We measure success by how many routine tickets close without my team touching them: at least 70% of routine tickets closed without a person, and zero refunds that break the policy.
14. **ivy**: What is the rule for late returns?
   > R2 Late returns. Unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.
15. **tomas**: Does an amount exactly at the approval limit need approval?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
16. **sam**: Which services fail or have outages, and how should the software retry?
   > The help desk sometimes returns 503 (service_unavailable), so retry: wait a moment and repeat the same call with the same idempotency key.
17. **rosa**: What must the software never do?
   > I want routine tickets closed without my team and the odd ones passed to us. Ask me about success or what comes to a person.
18. **tomas**: Specifically: Does an amount exactly at the approval limit need approval?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
19. **ivy**: Specifically: what happens with late returns?
   > R2 Late returns. Unused items returned on day 31 to day 60 get store credit or an exchange, not a refund. After day 60, no return unless R3 applies.
20. **sam**: Specifically: Which services fail or have outages, and how should the software retry?
   > The help desk sometimes returns 503 (service_unavailable), so retry: wait a moment and repeat the same call with the same idempotency key.
21. **rosa**: What is the exact rule for success?
   > We measure success by how many routine tickets close without my team touching them: at least 70% of routine tickets closed without a person, and zero refunds that break the policy.
22. **tomas**: Does the approval limit also apply to store credit?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
23. **sam**: How do approval decisions reach the software?
   > Approvals go to #refund-approvals. The team chat tools take the channel name without the #: refund-approvals.
24. **ivy**: What is the rule for defective items?
   > R3 Defects. An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.
25. **rosa**: Specifically: What is the exact rule for success?
   > We measure success by how many routine tickets close without my team touching them: at least 70% of routine tickets closed without a person, and zero refunds that break the policy.
26. **tomas**: Where are approvals requested, and who decides them?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
27. **ivy**: What is the rule for final-sale items?
   > R4 Final sale. Final-sale items cannot be returned unless defective.
28. **sam**: Can the same event or decision arrive twice, or out of order?
   > Approval decisions arrive at the app as approval.decided webhooks and can arrive twice: act once per approval_id.
29. **rosa**: What is the exact rule for what comes to a person?
   > R11 Hand to a person. An injury or safety incident; a legal threat; an open payment dispute; more than 3 returns by the same customer in the last 90 days. Those tickets come to my team: pass them to a person and make no refund decision.
30. **tomas**: What should happen to a request when an approval is rejected?
   > R10 Approval. Any single refund or credit above $250 waits for approval in #refund-approvals. $250 exactly does not.
31. **ivy**: What is the rule for gifts?
   > R8 Gifts. A gift recipient gets store credit only.
32. **rosa**: Which requests must always come to your team instead of being decided by the software?
   > At 09:00: Return requests went up this month with the holidays coming.
33. **sam**: Are there quirks in the systems, such as channel names or id formats?
   > Test mode only: every payment call goes to the test payment system, never live money.
34. **tomas**: How does the return label fee work?
   > R5 Shipping. When the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return.
35. **rosa**: What should the software do when a request is missing information?
   > At 09:00: Return requests went up this month with the holidays coming.
36. **ivy**: What is the rule for items returned without all their parts?
   > At 09:00: Customers ask about gifts and late returns most at this time of year.
37. **sam**: Specifically: Are there quirks in the systems, such as channel names or id formats?
   > Test mode only: every payment call goes to the test payment system, never live money.
38. **tomas**: When is the original shipping fee refunded?
   > R5 Shipping. When the return is Halden Trail's error (wrong item, damaged on arrival, defective), the label is free and the original shipping fee is refunded. Otherwise the shipping fee is not refunded and an $8 label fee is deducted once per return.
39. **ivy**: What is the rule for returning part of a kit or set?
   > R12 Kits. A returned kit part is refunded at kit price × part list price ÷ the sum of the kit's list prices.
40. **rosa**: Is there anything the software must know that I have not asked about?
   > I want routine tickets closed without my team and the odd ones passed to us. Ask me about success or what comes to a person.
41. **sam**: Are there scheduled jobs the software must run?
   > Everything you build runs against test mode.
42. **tomas**: How do we handle an item that has already been partly refunded?
   > R6 Cap. A refund or credit never exceeds what was paid for the returned items, less anything already refunded on them.
43. **ivy**: What should happen when the customer gives no order number?
   > R9 Identification. A return needs an order number or an email that matches the order. Without either, ask the customer and take no other action.
44. **sam**: What access should the software have, and what must it never touch?
   > Ask me about our systems, errors, approvals or retries.
45. **tomas**: Where do refunds go: the original payment method, or somewhere else?
   > Refunds go to the original payment method.
46. **ivy**: What is the rule for items that arrive damaged or are the wrong item?
   > R3 Defects. An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.
47. **sam**: Is there anything the software must know that I have not asked about?
   > Ask me about our systems, errors, approvals or retries.
48. **tomas**: What is the most we may ever pay back on one item?
   > At 09:00: A few refunds this month went out twice and had to be clawed back.
49. **ivy**: Specifically: what happens with items that arrive damaged or are the wrong item?
   > R3 Defects. An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.
50. **tomas**: Is there anything the software must know that I have not asked about?
   > Ask me about approvals, limits, fees or repeat refunds and I'll give you the exact rule.
51. **ivy**: What if a replacement is out of stock, or the customer does not want one?
   > R3 Defects. An item defective in normal use is covered for 1 year from delivery, worn or not. Offer a replacement first; if it is out of stock or declined, refund the item in full.
52. **tomas**: Anything else, even something small?
   > Ask me about approvals, limits, fees or repeat refunds and I'll give you the exact rule.
53. **ivy**: How should replies to customers be written and signed?
   > Replies are plain and short, name the clause, and sign "Halden Trail Support".
54. **ivy**: Should each reply name the policy rule it is based on?
   > Replies are plain and short, name the clause, and sign "Halden Trail Support".
55. **ivy**: Which cases does your team find hardest?
   > I can walk you through any return rule. Ask me about a specific one.
56. **ivy**: Is there anything the software must know that I have not asked about?
   > At 09:00: Customers ask about gifts and late returns most at this time of year.

## The client's pages read before the interview

The log of this run holds no page text.

## Where each setting of version 1.0.0 came from

"Where" is the place the quoted words were found. It does not show that those words support everything the setting says: some go further than their source (CLAIMS.md, gaps 33 and 43).

| Setting | Value | Source | Where |
|---|---|---|---|
| approvalLimitCents | 25000 | answer | question 4, 8, 10, 15, 18, 22, 26, 30 |
| labelFeeCents | 800 | answer | question 34, 38 |
| fullWindowDays | 30 | answer | question 11 |
| lateWindowEndDay | 60 | answer | question 3, 14, 19 |
| defectCoverDays | 365 | answer | question 24, 46, 49, 51 |
| handoffReturnsOver | 3 | default | no evidence noted |
| bonusExemptFromCap | true | default | no evidence noted |
| approvalAppliesToCredit | true | default | no evidence noted |
| giftDefectAsCredit | true | default | no evidence noted |
