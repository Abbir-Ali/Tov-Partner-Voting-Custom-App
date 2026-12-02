# Testing History

> Pre-H09 steps, kept for history; the app no longer has a database.

## Expiry test

In psql, expire a board:

```sql
update boards set "expiresAt" = now() - interval '1 day'
where "shareToken" = '<token>';
```

Then GET that token in the browser. Expected: 410 with code `"expired"`.

## From: Vote Page Test (Task 8)

### Expired link test

In psql:
```sql
update boards set "expiresAt" = now() - interval '1 day'
where "shareToken" = '<token>';
```

Then refresh vote page. Expected: "This board has closed" message with "Shop {Shop}" button.

## From: Vote Page Test (Task 8)

### Database verification (psql)

After voting:
```sql
-- Check votes were recorded
select v.id, v.verdict, v."voterName", v."createdAt"
from votes v
join board_items bi on v."boardItemId" = bi.id
join boards b on bi."boardId" = b.id
where b."shareToken" = '<token>';

-- Check board status after completion
select status, "votingCompletedAt", "partnerOpenedAt"
from boards where "shareToken" = '<token>';
-- Expected: status = 'VOTED', votingCompletedAt set, partnerOpenedAt set

-- Check rate limit counter
select "voteWrites", "voteWindowStart"
from boards where "shareToken" = '<token>';
```

## From: Vote Page Test (Task 8)

### Test order attribution without results page

Orders placed from the results page automatically include `_pvb_board` cart attributes. To test tracking when someone bypasses the results page (e.g., adds items to cart manually or shops after voting):

1. Complete voting on a board
2. Note the board ID from psql:
   ```sql
   select id from boards where "shareToken" = '<token>';
   ```
3. In storefront F12 console, add attributes to the cart:
   ```javascript
   fetch('/cart/update.js', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({
       attributes: {
         _pvb_board: '<board-id>'
       }
     })
   }).then(r => r.json()).then(console.log);
   ```
   Board ID comes from step 2 (the psql query).
4. Complete checkout with a test order
5. Check the events table after webhook processes:
   ```sql
   select * from events
   where "eventType" = 'ORDER' and "boardId" = '<board-id>'
   order by "recordedAt" desc limit 1;
   ```
   Expected: ORDER event linked to board with revenue captured.

## From: Klaviyo Notification Test (Task 10)

### Database check (psql)

```sql
-- Check notification status after voting
select id, status, "notifiedAt", "notifyAttempts", "notifyErrorCode"
from boards order by "createdAt" desc limit 5;

-- Check Klaviyo connection
select shop, "klaviyoKeyLast4", "klaviyoConnectedAt"
from shop_settings;
```
