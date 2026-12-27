# DOMAIN.md — Almacén Don Pepe (Operational Reality & Analytics)

## 1. Store Profile
- **Type:** Neighborhood corner store (*almacén de barrio*) in Chile selling *abarrotes*, *verduras*, *frutas*, and *pan*.
- **Users:** Multi-generational staff (older adult, ~40-year-old adult, 18+ staff). Speed, legibility, and mistake-proofing beat complex features.
- **No POS / No SII:** Cash and *fiado* tracking only. No card terminal or tax/boleta integrations.

## 2. Product Categories & Pricing Models
Every product uses one of four clear selling modes:
- **Barcoded Unit (`unit`):** Packaged *abarrotes* scanned via USB barcode scanner (keyboard-wedge input).
- **Non-Barcoded Unit (`unit`):** Loose items sold individually (e.g., apples, eggs, loose snacks) accessed via fast search or quick-tap buttons.
- **Weighted (`weight_g`):** *Verduras* and *frutas* weighed on a counter scale (e.g., lemons, tomatoes, potatoes). Priced per kilo (integer CLP), calculated from integer grams (`grams`) OR reverse-CLP (e.g., customer asks for `$1.000` → app shows exact grams).
- **Bundle (`bundle`):** Fixed-price bunches (e.g., *atado de cilantro*).
- **Bread (`pan`):** Bought from a local *panadería* with periodic (weekly/monthly) cost and price updates; sold by weight or reverse-CLP.

## 3. Counter Flow (Speed + Analytics)
- **Cart-Free Quick Counter:** Must feel as fast as a calculator + barcode scanner.
- **Lightweight Sale Logging:** To power analytics without slowing down the counter, staff can look up a price/weight and log the sale with a single tap/Enter (recording product, quantity/grams, total CLP, and payment type: `cash` or `fiado`).
- **Historical Price/Cost Snapshots:** Every logged sale MUST snapshot the product's `sale_price_clp` and current `cost_clp` at the moment of sale so future price changes never corrupt historical margin analytics.

## 4. Purchasing & Cost Tracking (Replacing the Paper Notebook)
- **Wholesale Suppliers:** Fixed unit or pack costs for *abarrotes*.
- **Feria (Produce):** Bought in bulk (*cajas*, *sacos*, *mallas*) at fluctuating prices. The app should calculate unit/kilo cost from bulk purchase price and weight/count.
- **Local Panadería:** Periodic cost/price updates for bread.
- **Merma (Shrinkage):** Spoiled or unsellable produce is logged separately (grams or units) so true produce margin accounts for waste.

## 5. Fiado (Trusted Neighbors Only)
- **Curated Directory:** Fiado is only for close, trusted neighbors (small customer list with optional notes/soft credit limit).
- **Immutable Ledger:** Append-only charges and payments; no edits or deletes.

## 6. Target Analytics (Schema Must Support These)
- **True Margin on Verduras/Frutas:** Sales revenue minus purchase cost minus *merma*.
- **Top Sellers & Peak Hours:** Which products move fastest and when the store is busiest.
- **Supplier & Feria Price Creep:** Historical purchase cost trends per product/supplier.
- **Inventory Cash & Turnover:** Which items tie up cash vs. move quickly.
- **Fiado Health:** Current balance per neighbor and how long balances stay unpaid.
