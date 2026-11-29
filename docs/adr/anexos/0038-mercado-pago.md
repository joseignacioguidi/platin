# Anexo del ADR 0038: respuestas de Mercado Pago, anonimizadas

Salida de `api:mp-probe fetch` del 2026-11-29, recortada a los campos que usa platin. Ids, nombres, montos, IPs y claves están reemplazados; la forma, los tipos y los valores de los enumerados son los reales.

## Poner plata en una reserva (`GET /v1/payments/:id`)

```json
{
  "id": "«id»",
  "operation_type": "partition_transfer",
  "status": "approved",
  "currency_id": "ARS",
  "transaction_amount": "«monto»",
  "date_approved": "2026-11-29T16:22:31.000-04:00",
  "description": null,
  "metadata": {},
  "collector_id": "«yo»",
  "payer": { "id": "«yo»" },
  "external_reference": "POTS3_«uuid de la reserva»_«otro id»_0_",
  "point_of_interaction": { "business_info": { "branch": "AM-to-POT - Partition Transfer" } },
  "amounts": {
    "payer": {
      "currency_id": "ARS",
      "transaction_source": {
        "partitions": [{ "partition": "available", "amount": "«monto»" }]
      }
    },
    "collector": {
      "currency_id": "ARS",
      "transaction_destination": {
        "fund_partition": "available_for_pots",
        "reserve_id": null,
        "subpartition": { "id": "«uuid de la reserva»", "name": "«nombre de la reserva»" }
      }
    }
  }
}
```

## Sacar plata de una reserva

Igual que el anterior, salvo:

```json
{
  "external_reference": "POTS3_«uuid de la reserva»_«otro id»_1_",
  "point_of_interaction": { "business_info": { "branch": "POT-to-AM-Partition Transfer" } },
  "amounts": {
    "payer": {
      "transaction_source": {
        "partitions": [
          {
            "partition": "available_for_pots",
            "amount": "«monto»",
            "subpartition": { "id": "«uuid de la reserva»", "name": "«nombre de la reserva»" }
          }
        ]
      }
    },
    "collector": {
      "transaction_destination": { "fund_partition": "available", "reserve_id": null }
    }
  }
}
```

## Ids según la búsqueda (30 días, 197 resultados, 137 pagos distintos)

| `operation_type` | Búsqueda como cobrador | Búsqueda como pagador |
| --- | --- | --- |
| `partition_transfer` | `collector_id` y `payer.id` = yo | `null` y `null` |
| `account_fund` | yo y yo | `null` y `null` |
| `money_transfer` (recibida) | yo y otra persona | — |
| `money_transfer` (enviada) | — | `null` y `null` |
| `regular_payment` | — | `null` y `null` (también en `GET /v1/payments/:id`) |
| `recurring_payment` | — | `null` y `null` |
