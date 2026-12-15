SELECT SUM(amount) AS total FROM {{ source('raw', 'orders') }}
