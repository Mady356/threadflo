Network: constrained. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 4.85 s (4.55 s–4.92 s) | 3.91 s (3.83 s–4.01 s) | -19% |
| purchaseStore | repeat | 3.63 s (3.20 s–3.72 s) | 2.85 s (2.39 s–2.96 s) | -21% |
| purchaseServer | cold | 6.11 s (5.94 s–6.58 s) | 4.15 s (4.06 s–4.25 s) | -32% |
| purchaseServer | repeat | 4.97 s (4.42 s–5.24 s) | 3.56 s (3.44 s–4.02 s) | -28% |
| productionScan | cold | 3.66 s (3.33 s–4.05 s) | 2.81 s (2.75 s–3.16 s) | -23% |
| productionScan | repeat | 3.06 s (2.98 s–3.26 s) | 2.27 s (2.24 s–2.33 s) | -26% |
| salesAdd | cold | 3.23 s (3.17 s–3.33 s) | 2.41 s (2.36 s–2.43 s) | -25% |
| salesAdd | repeat | 2.90 s (2.66 s–3.32 s) | 1.89 s (1.84 s–1.95 s) | -35% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 1.76 s, form 1.47 s, supplierFound 0.99 s, itemFound 0.45 s, itemSelected 0.17 s; after purchaseHome 0.92 s, form 1.49 s, supplierFound 0.97 s, itemFound 0.41 s, itemSelected 0.12 s
- purchaseStore repeat: before purchaseHome 1.66 s, form 0.46 s, supplierFound 0.97 s, itemFound 0.41 s, itemSelected 0.13 s; after purchaseHome 0.89 s, form 0.47 s, supplierFound 0.98 s, itemFound 0.40 s, itemSelected 0.11 s
- purchaseServer cold: before purchaseHome 1.74 s, form 2.05 s, supplierFound 1.03 s, itemFound 1.14 s, itemSelected 0.14 s; after purchaseHome 0.91 s, form 1.54 s, supplierFound 0.99 s, itemFound 0.56 s, itemSelected 0.14 s
- purchaseServer repeat: before purchaseHome 1.78 s, form 0.99 s, supplierFound 0.98 s, itemFound 1.08 s, itemSelected 0.13 s; after purchaseHome 0.90 s, form 1.00 s, supplierFound 0.96 s, itemFound 0.57 s, itemSelected 0.12 s
- productionScan cold: before productionHome 1.78 s, scanReady 0.47 s, productOpen 1.41 s; after productionHome 0.91 s, scanReady 0.49 s, productOpen 1.41 s
- productionScan repeat: before productionHome 1.66 s, scanReady 0.46 s, productOpen 0.94 s; after productionHome 0.88 s, scanReady 0.47 s, productOpen 0.92 s
- salesAdd cold: before salesHome 2.20 s, colourwayFound 0.92 s, lineVisible 0.11 s; after salesHome 1.41 s, colourwayFound 0.88 s, lineVisible 0.12 s
- salesAdd repeat: before salesHome 1.74 s, colourwayFound 1.01 s, lineVisible 0.15 s; after salesHome 0.89 s, colourwayFound 0.89 s, lineVisible 0.12 s
