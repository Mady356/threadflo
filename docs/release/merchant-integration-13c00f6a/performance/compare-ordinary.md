Network: ordinary. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 3.69 s (2.08 s–3.76 s) | 2.29 s (2.15 s–3.63 s) | -38% |
| purchaseStore | repeat | 2.34 s (1.92 s–3.60 s) | 2.08 s (1.96 s–2.43 s) | -11% |
| purchaseServer | cold | 3.88 s (3.44 s–4.95 s) | 2.77 s (2.69 s–3.23 s) | -29% |
| purchaseServer | repeat | 3.29 s (3.25 s–5.03 s) | 2.56 s (2.12 s–2.81 s) | -22% |
| productionScan | cold | 3.46 s (2.44 s–3.58 s) | 2.44 s (2.41 s–2.48 s) | -29% |
| productionScan | repeat | 3.51 s (2.37 s–3.54 s) | 2.39 s (2.33 s–2.45 s) | -32% |
| salesAdd | cold | 3.07 s (2.96 s–4.69 s) | 2.17 s (1.95 s–2.22 s) | -29% |
| salesAdd | repeat | 4.66 s (4.55 s–4.73 s) | 2.00 s (1.94 s–2.07 s) | -57% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 2.07 s, form 0.47 s, supplierFound 0.45 s, itemFound 0.51 s, itemSelected 0.17 s; after purchaseHome 0.53 s, form 0.63 s, supplierFound 0.44 s, itemFound 0.52 s, itemSelected 0.16 s
- purchaseStore repeat: before purchaseHome 0.92 s, form 0.38 s, supplierFound 0.37 s, itemFound 0.47 s, itemSelected 0.18 s; after purchaseHome 0.46 s, form 0.44 s, supplierFound 0.41 s, itemFound 0.56 s, itemSelected 0.19 s
- purchaseServer cold: before purchaseHome 1.02 s, form 1.11 s, supplierFound 0.42 s, itemFound 1.12 s, itemSelected 0.19 s; after purchaseHome 0.54 s, form 1.13 s, supplierFound 0.44 s, itemFound 0.45 s, itemSelected 0.20 s
- purchaseServer repeat: before purchaseHome 0.47 s, form 1.10 s, supplierFound 0.41 s, itemFound 1.13 s, itemSelected 0.18 s; after purchaseHome 0.94 s, form 0.60 s, supplierFound 0.44 s, itemFound 0.41 s, itemSelected 0.16 s
- productionScan cold: before productionHome 2.02 s, scanReady 0.53 s, productOpen 0.92 s; after productionHome 0.98 s, scanReady 0.52 s, productOpen 0.94 s
- productionScan repeat: before productionHome 2.06 s, scanReady 0.51 s, productOpen 0.94 s; after productionHome 0.95 s, scanReady 0.49 s, productOpen 0.94 s
- salesAdd cold: before salesHome 0.96 s, colourwayFound 1.95 s, lineVisible 0.16 s; after salesHome 0.95 s, colourwayFound 1.07 s, lineVisible 0.15 s
- salesAdd repeat: before salesHome 2.11 s, colourwayFound 2.41 s, lineVisible 0.15 s; after salesHome 0.93 s, colourwayFound 0.92 s, lineVisible 0.15 s
