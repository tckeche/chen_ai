Hi, I need a quick summary of last week's orders.

The export is at `/app/data/orders.csv`. Each row is one order with these columns: `order_id`, `product`, `quantity`, `unit_price` and `status`.

Please write `/app/output/report.json` with exactly these three keys:

- `completed_orders`: how many orders have the status `completed`.
- `total_revenue`: the sum of `quantity` times `unit_price` over those completed orders, as a number rounded to 2 decimal places. It is checked to within 0.01.
- `top_product`: the name of the product that brought in the most revenue from completed orders.

Orders with any other status (some were refunded and some were cancelled) must be left out of all three figures.

Python 3 is installed. Nothing else needs to be delivered.
