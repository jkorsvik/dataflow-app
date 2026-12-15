CREATE TABLE invoices (id INT PRIMARY KEY, store_id INT, amount DECIMAL(14,2));
CREATE TABLE stores (store_id INT PRIMARY KEY, region VARCHAR(50));

CREATE VIEW regional_sales AS
SELECT s.region, SUM(i.amount) AS revenue
FROM invoices i
JOIN stores s ON i.store_id = s.store_id
GROUP BY s.region;

CREATE VIEW results AS SELECT region, revenue AS sales FROM regional_sales;
