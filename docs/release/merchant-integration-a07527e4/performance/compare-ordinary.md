Network: ordinary. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 2.13 s (1.90 s–2.72 s) | 2.56 s (2.46 s–2.62 s) | +20% |
| purchaseStore | repeat | 2.97 s (2.32 s–3.18 s) | 2.32 s (1.87 s–2.50 s) | -22% |
| purchaseServer | cold | 3.05 s (2.67 s–3.67 s) | 2.58 s (1.86 s–3.09 s) | -16% |
| purchaseServer | repeat | 3.81 s (3.45 s–4.21 s) | 2.27 s (2.06 s–3.00 s) | -41% |
| productionScan | cold | 2.38 s (2.25 s–3.18 s) | 2.25 s (2.25 s–2.42 s) | -5% |
| productionScan | repeat | 3.10 s (2.95 s–3.34 s) | 2.29 s (2.25 s–2.36 s) | -26% |
| salesAdd | cold | 2.92 s (2.35 s–3.33 s) | 2.07 s (1.91 s–2.10 s) | -29% |
| salesAdd | repeat | 3.74 s (3.64 s–3.86 s) | 1.90 s (1.87 s–2.44 s) | -49% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 0.90 s, form 0.33 s, supplierFound 0.34 s, itemFound 0.41 s, itemSelected 0.15 s; after purchaseHome 0.94 s, form 0.40 s, supplierFound 0.40 s, itemFound 0.64 s, itemSelected 0.17 s
- purchaseStore repeat: before purchaseHome 1.71 s, form 0.37 s, supplierFound 0.34 s, itemFound 0.41 s, itemSelected 0.14 s; after purchaseHome 0.93 s, form 0.33 s, supplierFound 0.36 s, itemFound 0.55 s, itemSelected 0.15 s
- purchaseServer cold: before purchaseHome 0.93 s, form 0.97 s, supplierFound 0.39 s, itemFound 0.63 s, itemSelected 0.13 s; after purchaseHome 0.93 s, form 0.69 s, supplierFound 0.39 s, itemFound 0.40 s, itemSelected 0.16 s
- purchaseServer repeat: before purchaseHome 1.68 s, form 1.02 s, supplierFound 0.40 s, itemFound 0.59 s, itemSelected 0.12 s; after purchaseHome 0.91 s, form 0.51 s, supplierFound 0.37 s, itemFound 0.31 s, itemSelected 0.15 s
- productionScan cold: before productionHome 0.94 s, scanReady 0.53 s, productOpen 0.91 s; after productionHome 0.91 s, scanReady 0.45 s, productOpen 0.90 s
- productionScan repeat: before productionHome 1.75 s, scanReady 0.46 s, productOpen 0.89 s; after productionHome 0.91 s, scanReady 0.46 s, productOpen 0.92 s
- salesAdd cold: before salesHome 0.89 s, colourwayFound 1.87 s, lineVisible 0.16 s; after salesHome 0.97 s, colourwayFound 0.91 s, lineVisible 0.19 s
- salesAdd repeat: before salesHome 1.77 s, colourwayFound 1.86 s, lineVisible 0.11 s; after salesHome 0.92 s, colourwayFound 0.86 s, lineVisible 0.11 s
