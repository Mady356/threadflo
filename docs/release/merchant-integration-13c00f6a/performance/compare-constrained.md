Network: constrained. CPU 4x. Samples per cell: 5.
| Journey | Visit | Before median (min–max) | After median (min–max) | Change |
|---|---|---|---|---|
| purchaseStore | cold | 5.22 s (4.79 s–5.34 s) | 3.79 s (3.74 s–3.96 s) | -27% |
| purchaseStore | repeat | 3.77 s (3.66 s–4.26 s) | 2.79 s (2.65 s–3.01 s) | -26% |
| purchaseServer | cold | 6.54 s (6.51 s–6.71 s) | 4.16 s (3.99 s–4.23 s) | -36% |
| purchaseServer | repeat | 5.43 s (4.94 s–5.66 s) | 3.52 s (3.46 s–3.57 s) | -35% |
| productionScan | cold | 4.07 s (4.05 s–4.34 s) | 2.79 s (2.53 s–2.80 s) | -31% |
| productionScan | repeat | 3.49 s (3.44 s–3.72 s) | 2.23 s (2.21 s–2.33 s) | -36% |
| salesAdd | cold | 4.56 s (4.54 s–5.06 s) | 2.48 s (2.36 s–2.49 s) | -46% |
| salesAdd | repeat | 4.56 s (4.55 s–4.66 s) | 1.86 s (1.83 s–1.95 s) | -59% |

Step medians (time since previous step):
- purchaseStore cold: before purchaseHome 1.99 s, form 1.54 s, supplierFound 1.05 s, itemFound 0.46 s, itemSelected 0.17 s; after purchaseHome 0.89 s, form 1.44 s, supplierFound 0.95 s, itemFound 0.41 s, itemSelected 0.10 s
- purchaseStore repeat: before purchaseHome 1.96 s, form 0.59 s, supplierFound 0.57 s, itemFound 0.46 s, itemSelected 0.18 s; after purchaseHome 0.88 s, form 0.45 s, supplierFound 0.96 s, itemFound 0.41 s, itemSelected 0.08 s
- purchaseServer cold: before purchaseHome 2.08 s, form 2.07 s, supplierFound 1.04 s, itemFound 1.18 s, itemSelected 0.16 s; after purchaseHome 0.90 s, form 1.57 s, supplierFound 0.97 s, itemFound 0.58 s, itemSelected 0.13 s
- purchaseServer repeat: before purchaseHome 1.97 s, form 1.08 s, supplierFound 1.01 s, itemFound 1.20 s, itemSelected 0.16 s; after purchaseHome 0.90 s, form 0.98 s, supplierFound 0.97 s, itemFound 0.55 s, itemSelected 0.11 s
- productionScan cold: before productionHome 2.09 s, scanReady 0.54 s, productOpen 1.44 s; after productionHome 0.90 s, scanReady 0.47 s, productOpen 1.42 s
- productionScan repeat: before productionHome 2.05 s, scanReady 0.49 s, productOpen 0.95 s; after productionHome 0.90 s, scanReady 0.45 s, productOpen 0.88 s
- salesAdd cold: before salesHome 2.50 s, colourwayFound 1.89 s, lineVisible 0.16 s; after salesHome 1.42 s, colourwayFound 0.93 s, lineVisible 0.14 s
- salesAdd repeat: before salesHome 2.03 s, colourwayFound 2.40 s, lineVisible 0.12 s; after salesHome 0.90 s, colourwayFound 0.85 s, lineVisible 0.10 s
