Network: ordinary. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 2.81 s (2.29 s–3.29 s) | 2.31 s (2.03 s–2.32 s) | -18% |
| purchaseStore | repeat | 2.14 s (1.68 s–3.08 s) | 2.81 s (2.10 s–3.29 s) | +31% |
| purchaseServer | cold | 3.54 s (3.01 s–3.56 s) | 3.55 s (3.21 s–4.18 s) | 0% |
| purchaseServer | repeat | 4.45 s (4.02 s–4.48 s) | 4.34 s (3.46 s–4.54 s) | -2% |
| productionScan | cold | 2.31 s (2.27 s–3.30 s) | 2.35 s (2.33 s–3.25 s) | +2% |
| productionScan | repeat | 3.21 s (3.17 s–3.33 s) | 3.23 s (2.37 s–3.46 s) | +1% |
| salesAdd | cold | 2.91 s (2.87 s–3.88 s) | 2.09 s (1.90 s–3.10 s) | -28% |
| salesAdd | repeat | 3.76 s (2.93 s–3.94 s) | 2.88 s (2.83 s–2.95 s) | -24% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 1.40 s, form 0.40 s, supplierFound 0.40 s, itemFound 0.44 s, itemSelected 0.16 s; after purchaseHome 0.92 s, form 0.43 s, supplierFound 0.37 s, itemFound 0.43 s, itemSelected 0.15 s
- purchaseStore repeat: before purchaseHome 0.92 s, form 0.31 s, supplierFound 0.37 s, itemFound 0.39 s, itemSelected 0.14 s; after purchaseHome 1.48 s, form 0.33 s, supplierFound 0.39 s, itemFound 0.43 s, itemSelected 0.17 s
- purchaseServer cold: before purchaseHome 0.93 s, form 1.01 s, supplierFound 0.38 s, itemFound 1.05 s, itemSelected 0.15 s; after purchaseHome 0.94 s, form 1.02 s, supplierFound 0.38 s, itemFound 1.05 s, itemSelected 0.15 s
- purchaseServer repeat: before purchaseHome 1.92 s, form 0.99 s, supplierFound 0.35 s, itemFound 1.05 s, itemSelected 0.13 s; after purchaseHome 1.79 s, form 0.99 s, supplierFound 0.36 s, itemFound 1.05 s, itemSelected 0.13 s
- productionScan cold: before productionHome 0.92 s, scanReady 0.47 s, productOpen 0.92 s; after productionHome 0.95 s, scanReady 0.48 s, productOpen 0.91 s
- productionScan repeat: before productionHome 1.89 s, scanReady 0.45 s, productOpen 0.88 s; after productionHome 1.87 s, scanReady 0.47 s, productOpen 0.88 s
- salesAdd cold: before salesHome 0.92 s, colourwayFound 1.86 s, lineVisible 0.13 s; after salesHome 1.06 s, colourwayFound 0.91 s, lineVisible 0.11 s
- salesAdd repeat: before salesHome 1.76 s, colourwayFound 1.89 s, lineVisible 0.12 s; after salesHome 1.90 s, colourwayFound 0.87 s, lineVisible 0.11 s
