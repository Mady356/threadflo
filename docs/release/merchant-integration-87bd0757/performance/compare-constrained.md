Network: constrained. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 4.90 s (4.82 s–4.92 s) | 4.99 s (4.64 s–5.10 s) | +2% |
| purchaseStore | repeat | 3.85 s (3.68 s–3.95 s) | 3.97 s (3.87 s–4.01 s) | +3% |
| purchaseServer | cold | 6.10 s (6.06 s–6.13 s) | 6.10 s (5.96 s–6.16 s) | 0% |
| purchaseServer | repeat | 5.03 s (4.81 s–5.07 s) | 5.02 s (4.53 s–5.13 s) | 0% |
| productionScan | cold | 3.90 s (3.80 s–3.98 s) | 3.74 s (3.37 s–4.11 s) | -4% |
| productionScan | repeat | 3.26 s (3.13 s–3.42 s) | 3.19 s (3.17 s–3.23 s) | -2% |
| salesAdd | cold | 4.39 s (4.30 s–4.43 s) | 3.34 s (3.27 s–3.55 s) | -24% |
| salesAdd | repeat | 3.87 s (3.75 s–4.32 s) | 2.80 s (2.59 s–2.95 s) | -28% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 1.86 s, form 1.49 s, supplierFound 0.99 s, itemFound 0.41 s, itemSelected 0.15 s; after purchaseHome 1.94 s, form 1.46 s, supplierFound 1.02 s, itemFound 0.41 s, itemSelected 0.15 s
- purchaseStore repeat: before purchaseHome 1.88 s, form 0.48 s, supplierFound 0.97 s, itemFound 0.40 s, itemSelected 0.12 s; after purchaseHome 1.92 s, form 0.48 s, supplierFound 0.97 s, itemFound 0.48 s, itemSelected 0.12 s
- purchaseServer cold: before purchaseHome 1.88 s, form 2.02 s, supplierFound 0.99 s, itemFound 1.06 s, itemSelected 0.14 s; after purchaseHome 1.88 s, form 2.00 s, supplierFound 0.99 s, itemFound 1.09 s, itemSelected 0.13 s
- purchaseServer repeat: before purchaseHome 1.86 s, form 1.02 s, supplierFound 0.96 s, itemFound 1.06 s, itemSelected 0.11 s; after purchaseHome 1.88 s, form 1.00 s, supplierFound 0.96 s, itemFound 1.07 s, itemSelected 0.11 s
- productionScan cold: before productionHome 1.99 s, scanReady 0.48 s, productOpen 1.43 s; after productionHome 1.81 s, scanReady 0.53 s, productOpen 1.40 s
- productionScan repeat: before productionHome 1.91 s, scanReady 0.45 s, productOpen 0.90 s; after productionHome 1.85 s, scanReady 0.47 s, productOpen 0.88 s
- salesAdd cold: before salesHome 2.40 s, colourwayFound 1.87 s, lineVisible 0.12 s; after salesHome 2.34 s, colourwayFound 0.88 s, lineVisible 0.12 s
- salesAdd repeat: before salesHome 1.86 s, colourwayFound 1.90 s, lineVisible 0.11 s; after salesHome 1.84 s, colourwayFound 0.85 s, lineVisible 0.11 s
