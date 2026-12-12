Network: ordinary. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 2.48 s (2.02 s–3.25 s) | 2.27 s (1.81 s–2.29 s) | -9% |
| purchaseStore | repeat | 2.62 s (2.20 s–3.00 s) | 2.05 s (1.56 s–2.28 s) | -22% |
| purchaseServer | cold | 3.35 s (2.83 s–4.79 s) | 2.40 s (1.95 s–2.55 s) | -28% |
| purchaseServer | repeat | 3.98 s (2.76 s–4.64 s) | 2.35 s (2.22 s–2.64 s) | -41% |
| productionScan | cold | 2.33 s (2.28 s–3.34 s) | 2.34 s (2.28 s–2.44 s) | 0% |
| productionScan | repeat | 3.10 s (2.35 s–3.18 s) | 2.26 s (2.21 s–2.41 s) | -27% |
| salesAdd | cold | 2.85 s (1.95 s–3.02 s) | 2.05 s (1.99 s–2.09 s) | -28% |
| salesAdd | repeat | 2.71 s (1.92 s–2.80 s) | 1.89 s (1.87 s–1.94 s) | -30% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 0.92 s, form 0.46 s, supplierFound 0.44 s, itemFound 0.49 s, itemSelected 0.16 s; after purchaseHome 0.94 s, form 0.35 s, supplierFound 0.38 s, itemFound 0.44 s, itemSelected 0.16 s
- purchaseStore repeat: before purchaseHome 1.21 s, form 0.38 s, supplierFound 0.41 s, itemFound 0.46 s, itemSelected 0.14 s; after purchaseHome 0.88 s, form 0.29 s, supplierFound 0.35 s, itemFound 0.38 s, itemSelected 0.14 s
- purchaseServer cold: before purchaseHome 0.48 s, form 1.10 s, supplierFound 0.47 s, itemFound 1.14 s, itemSelected 0.14 s; after purchaseHome 0.91 s, form 0.63 s, supplierFound 0.40 s, itemFound 0.32 s, itemSelected 0.15 s
- purchaseServer repeat: before purchaseHome 0.47 s, form 1.55 s, supplierFound 0.47 s, itemFound 1.21 s, itemSelected 0.25 s; after purchaseHome 0.92 s, form 0.52 s, supplierFound 0.39 s, itemFound 0.37 s, itemSelected 0.15 s
- productionScan cold: before productionHome 0.91 s, scanReady 0.47 s, productOpen 0.95 s; after productionHome 0.92 s, scanReady 0.50 s, productOpen 0.93 s
- productionScan repeat: before productionHome 1.74 s, scanReady 0.47 s, productOpen 0.90 s; after productionHome 0.90 s, scanReady 0.46 s, productOpen 0.90 s
- salesAdd cold: before salesHome 1.82 s, colourwayFound 0.87 s, lineVisible 0.15 s; after salesHome 1.01 s, colourwayFound 0.91 s, lineVisible 0.14 s
- salesAdd repeat: before salesHome 1.72 s, colourwayFound 0.87 s, lineVisible 0.12 s; after salesHome 0.90 s, colourwayFound 0.87 s, lineVisible 0.12 s
