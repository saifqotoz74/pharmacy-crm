# Pharmacy Refill CRM

Follow up with repeat-prescription customers before they run out. Static page, data saved in the browser (localStorage).

## What it does
- Add customers with medication, last fill date and days supplied. The next refill date is calculated.
- **Refill board** lists everyone due within 3, 7, 14 or 30 days (overdue first) in three columns: Due, Contacted, Confirmed. Move a customer along; "Picked up" resets the cycle from today.
- Short notes per contact are kept with the customer.

## Not included
No SMS or WhatsApp sending (you make the call or message yourself), no login, no data export, single browser only. Customer health data is sensitive: keep the device protected and check local privacy rules before using real data.

## Run
Open `index.html`.

## Test
`node test.js`
