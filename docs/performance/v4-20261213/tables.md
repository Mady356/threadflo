
### CPU 4 slowdown, ordinary network

| Measure | Before p50 / p95 | After p50 / p95 | p50 change | Samples |
|---|---|---|---|---|
| cold.Purchase | 875 ms / 949 ms | 908 ms / 1.01 s | 4% | 5 / 5 |
| cold.Production | 1.06 s / 1.16 s | 1.17 s / 1.22 s | 10% | 5 / 5 |
| cold.Sales | 1.22 s / 1.30 s | 1.07 s / 1.45 s | -12% | 5 / 5 |
| cold.SalesResults | 2.44 s / 2.62 s | 1.57 s / 2.08 s | -36% | 5 / 5 |
| cold.More | 998 ms / 1.13 s | 1.04 s / 1.12 s | 4% | 5 / 5 |
| startup.auth | 548 ms / 576 ms | 584 ms / 863 ms | 7% | 5 / 5 |
| reopen.Purchase | 529 ms / 580 ms | 572 ms / 697 ms | 8% | 5 / 5 |
| reopen.Production | 672 ms / 1.37 s | 682 ms / 905 ms | 1% | 5 / 5 |
| reopen.Sales | 730 ms / 762 ms | 688 ms / 771 ms | -6% | 5 / 5 |
| reopen.SalesResults | 1.50 s / 1.83 s | 1.06 s / 1.13 s | -29% | 5 / 5 |
| reopen.More | 552 ms / 553 ms | 600 ms / 689 ms | 9% | 5 / 5 |
| feedback.tab | 11 ms / 18 ms | 14 ms / 23 ms | 27% | 40 / 40 |
| warm.Purchase | 70 ms / 100 ms | 93 ms / 169 ms | 33% | 10 / 10 |
| warm.Production | 91 ms / 167 ms | 137 ms / 214 ms | 51% | 10 / 10 |
| warm.Sales | 151 ms / 211 ms | 177 ms / 398 ms | 17% | 10 / 10 |
| warm.More | 71 ms / 123 ms | 95 ms / 147 ms | 34% | 10 / 10 |
| search.sales | 619 ms / 734 ms | 731 ms / 1.04 s | 18% | 15 / 15 |
| add.sale | 25 ms / 63 ms | 30 ms / 86 ms | 20% | 15 / 15 |
| scan.production | 385 ms / 464 ms | 253 ms / 298 ms | -34% | 15 / 15 |
| scan.productionJobs | 593 ms / 698 ms | 479 ms / 542 ms | -19% | 15 / 15 |
| lookup.supplier | 201 ms / 205 ms | 199 ms / 221 ms | -1% | 5 / 5 |
| search.purchaseItem | 93 ms / 136 ms | 139 ms / 200 ms | 49% | 5 / 5 |

### CPU 4 slowdown, constrained network

| Measure | Before p50 / p95 | After p50 / p95 | p50 change | Samples |
|---|---|---|---|---|
| cold.Purchase | 2.74 s / 2.80 s | 2.71 s / 2.81 s | -1% | 5 / 5 |
| cold.Production | 3.66 s / 3.75 s | 3.65 s / 3.73 s | 0% | 5 / 5 |
| cold.Sales | 3.86 s / 4.06 s | 3.83 s / 3.89 s | -1% | 5 / 5 |
| cold.SalesResults | 4.34 s / 4.65 s | 4.19 s / 4.25 s | -4% | 5 / 5 |
| cold.More | 2.84 s / 2.86 s | 2.78 s / 2.81 s | -2% | 5 / 5 |
| startup.auth | 2.24 s / 2.29 s | 2.23 s / 2.25 s | -1% | 5 / 5 |
| reopen.Purchase | 666 ms / 684 ms | 650 ms / 724 ms | -2% | 5 / 5 |
| reopen.Production | 865 ms / 996 ms | 873 ms / 899 ms | 1% | 5 / 5 |
| reopen.Sales | 869 ms / 888 ms | 871 ms / 957 ms | 0% | 5 / 5 |
| reopen.SalesResults | 1.34 s / 1.47 s | 1.24 s / 1.32 s | -8% | 5 / 5 |
| reopen.More | 668 ms / 780 ms | 678 ms / 687 ms | 1% | 5 / 5 |
| feedback.tab | 12 ms / 19 ms | 13 ms / 23 ms | 8% | 40 / 40 |
| warm.Purchase | 61 ms / 88 ms | 72 ms / 173 ms | 18% | 10 / 10 |
| warm.Production | 90 ms / 170 ms | 83 ms / 152 ms | -8% | 10 / 10 |
| warm.Sales | 270 ms / 385 ms | 272 ms / 370 ms | 1% | 10 / 10 |
| warm.More | 209 ms / 254 ms | 210 ms / 232 ms | 0% | 10 / 10 |
| search.sales | 655 ms / 731 ms | 643 ms / 793 ms | -2% | 15 / 15 |
| add.sale | 27 ms / 50 ms | 26 ms / 37 ms | -4% | 15 / 15 |
| scan.production | 585 ms / 950 ms | 398 ms / 738 ms | -32% | 15 / 15 |
| scan.productionJobs | 808 ms / 1.22 s | 632 ms / 955 ms | -22% | 15 / 15 |
| lookup.supplier | 334 ms / 346 ms | 338 ms / 353 ms | 1% | 5 / 5 |
| search.purchaseItem | 305 ms / 342 ms | 314 ms / 378 ms | 3% | 5 / 5 |

### CPU 6 slowdown, ordinary network

| Measure | Before p50 / p95 | After p50 / p95 | p50 change | Samples |
|---|---|---|---|---|
| cold.Purchase | 1.56 s / 1.78 s | 1.31 s / 1.50 s | -16% | 5 / 5 |
| cold.Production | 1.77 s / 2.07 s | 1.56 s / 1.71 s | -12% | 5 / 5 |
| cold.Sales | 1.52 s / 2.24 s | 1.45 s / 1.57 s | -5% | 5 / 5 |
| cold.SalesResults | 2.26 s / 2.90 s | 1.90 s / 2.04 s | -16% | 5 / 5 |
| cold.More | 1.49 s / 3.33 s | 1.23 s / 1.28 s | -17% | 5 / 5 |
| startup.auth | 905 ms / 1.10 s | 810 ms / 1.12 s | -10% | 5 / 5 |
| reopen.Purchase | 708 ms / 763 ms | 715 ms / 844 ms | 1% | 5 / 5 |
| reopen.Production | 844 ms / 956 ms | 906 ms / 942 ms | 7% | 5 / 5 |
| reopen.Sales | 968 ms / 1.17 s | 870 ms / 956 ms | -10% | 5 / 5 |
| reopen.SalesResults | 2.50 s / 2.89 s | 1.29 s / 1.43 s | -48% | 5 / 5 |
| reopen.More | 683 ms / 773 ms | 700 ms / 810 ms | 2% | 5 / 5 |
| feedback.tab | 20 ms / 38 ms | 19 ms / 36 ms | -5% | 40 / 40 |
| warm.Purchase | 154 ms / 276 ms | 111 ms / 163 ms | -28% | 10 / 10 |
| warm.Production | 147 ms / 297 ms | 140 ms / 349 ms | -5% | 10 / 10 |
| warm.Sales | 190 ms / 268 ms | 211 ms / 385 ms | 11% | 10 / 10 |
| warm.More | 179 ms / 236 ms | 154 ms / 262 ms | -14% | 10 / 10 |
| search.sales | 672 ms / 887 ms | 622 ms / 730 ms | -7% | 15 / 15 |
| add.sale | 56 ms / 83 ms | 45 ms / 71 ms | -20% | 15 / 15 |
| scan.production | 483 ms / 704 ms | 298 ms / 381 ms | -38% | 15 / 15 |
| scan.productionJobs | 708 ms / 924 ms | 513 ms / 618 ms | -28% | 15 / 15 |
| lookup.supplier | 224 ms / 253 ms | 224 ms / 255 ms | 0% | 5 / 5 |
| search.purchaseItem | 96 ms / 109 ms | 85 ms / 131 ms | -11% | 5 / 5 |

### CPU 6 slowdown, constrained network

| Measure | Before p50 / p95 | After p50 / p95 | p50 change | Samples |
|---|---|---|---|---|
| cold.Purchase | 3.01 s / 3.14 s | 3.12 s / 3.16 s | 4% | 5 / 5 |
| cold.Production | 4.11 s / 4.15 s | 3.81 s / 3.88 s | -7% | 5 / 5 |
| cold.Sales | 4.25 s / 4.36 s | 4.18 s / 4.24 s | -2% | 5 / 5 |
| cold.SalesResults | 4.86 s / 4.96 s | 4.67 s / 4.84 s | -4% | 5 / 5 |
| cold.More | 3.11 s / 3.43 s | 2.98 s / 3.17 s | -4% | 5 / 5 |
| startup.auth | 2.44 s / 2.55 s | 2.53 s / 2.59 s | 3% | 5 / 5 |
| reopen.Purchase | 745 ms / 790 ms | 856 ms / 1.21 s | 15% | 5 / 5 |
| reopen.Production | 999 ms / 1.01 s | 1.03 s / 1.04 s | 3% | 5 / 5 |
| reopen.Sales | 991 ms / 1.13 s | 993 ms / 1.17 s | 0% | 5 / 5 |
| reopen.SalesResults | 1.47 s / 1.75 s | 1.49 s / 1.56 s | 2% | 5 / 5 |
| reopen.More | 728 ms / 932 ms | 891 ms / 958 ms | 22% | 5 / 5 |
| feedback.tab | 19 ms / 32 ms | 20 ms / 27 ms | 5% | 40 / 40 |
| warm.Purchase | 93 ms / 135 ms | 95 ms / 269 ms | 2% | 10 / 10 |
| warm.Production | 128 ms / 235 ms | 132 ms / 276 ms | 3% | 10 / 10 |
| warm.Sales | 341 ms / 432 ms | 357 ms / 448 ms | 5% | 10 / 10 |
| warm.More | 248 ms / 320 ms | 241 ms / 258 ms | -3% | 10 / 10 |
| search.sales | 655 ms / 958 ms | 637 ms / 988 ms | -3% | 15 / 15 |
| add.sale | 45 ms / 89 ms | 52 ms / 76 ms | 16% | 15 / 15 |
| scan.production | 600 ms / 944 ms | 464 ms / 800 ms | -23% | 15 / 15 |
| scan.productionJobs | 858 ms / 1.17 s | 684 ms / 1.01 s | -20% | 15 / 15 |
| lookup.supplier | 349 ms / 361 ms | 370 ms / 404 ms | 6% | 5 / 5 |
| search.purchaseItem | 247 ms / 294 ms | 258 ms / 310 ms | 4% | 5 / 5 |
