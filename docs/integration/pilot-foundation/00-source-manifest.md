# Source manifest

Fetched 30 November 2026. Each remote head matched the reviewed checkpoint. No newer commit was on those branches at fetch time.

| PR | Branch | SHA | Role on this line |
| --- | --- | --- | --- |
| #53 | `integration/threadflo-unified-v3` | `b38dd7b25c2feb1cca88357579468a9069381047` | Start. Fast-forwarded, not merged from older `main`. |
| #54 | `docs/post-consolidation-audit` | `97dbef19b78060b70f8da083f1afc51437d716eb` | Fast-forward. One commit on #53. |
| #55 | `feature/connect-infrastructure` | `d6a0ac225542659e048f999e0a9df5a00f3394e6` | Fast-forward. Latest Connect, including `dc38f031` and `d6a0ac22`. |
| #56 | `feature/canonical-data-authority` | `e2cf9cf4a6fcd07b43ba2e2dba80235c0e247690` | Merged at `dd6c0570`. |
| #58 | `feature/product-operations-generalization` | `8855e7e2fa5e608fad799fb3f8ab88f429f81213` | Merged at `7b82fb22`. |
| #57 | `feature/category-independent-vision` | `6d87666aa6d0a139e7ee1dd395c9f513daf3ef71` | Merged at `9873a326`. |
| #59 | `feature/provider-normalizers-projection` | `1ce0fafba8960da71b69bc8f22bfad706b0ca52b` | Merged at `15c5b982`. |

All seven SHAs are ancestors of this branch. #57 and #58 were built from canonical `2aae4e0d995a3ad1bda7c4bfebb8b8220aafac32`, before `e2cf9cf4`. #59 merged the older Connect checkpoint `647ff7a76d2c1b7452280c1b6f55e38a78966e9e` at `0b7a31ac`. This line kept the later Connect commits `dc38f031513421345200b52728ea5d06c36c8089` and `d6a0ac225542659e048f999e0a9df5a00f3394e6`, and the later canonical commit `e2cf9cf4`.

## Integration commits

| SHA | Commit |
| --- | --- |
| `dd6c0570ad88b0d77cfb6ecbe8d05264e8956101` | Merge canonical contract 1.1.0 and Connect envelope 1.2 into the latest Connect line. Parents: `d6a0ac22`, `e2cf9cf4`. |
| `7b82fb22c33e815ae81686caa967e77647e7e37a` | Merge product and inventory generalization. Parents: `dd6c0570`, `8855e7e2`. |
| `9873a326c9bbef22b0fd7d2ad2d86219c767277c` | Merge category-independent vision. Parents: `7b82fb22`, `6d87666a`. |
| `15c5b9821ba60c690694882a5cde3ac3f9fede61` | Merge provider normalizers. Parents: `9873a326`, `1ce0fafb`. |
| `7f7198cb77fd5bef4fc08e028200fd2a995e0e03` | Align merged contracts so the tree typechecks. |
| `23959b7082094c54bc0abe2ee5e48976140216fd` | Update integration checks for projection 1.1.0 and research schema 20. |
| `8be4d618c6fbb05408175cc1c77bdad4bd26cb0f` | Keep public-route markers inside route modules so Next.js can build. |
| `81db5b7f26bb5606eca7697f95aba1a4388f0dff` | Name the stock-conflict check for lineage ordering. |

`package-lock.json` blob `e767f6c3bcee3c00e6f67ff7fb14085d0a940b9f` is identical on #53, #55, #56, #59, and this branch. Dependencies were installed with `npm ci --ignore-scripts`. No dependency version was changed.

`supabase/migrations` is identical to #53. `lib/research/migrations` is identical to #55.

Executable code checkpoint for this handoff: `81db5b7f26bb5606eca7697f95aba1a4388f0dff`. The evidence commit that follows does not change product code.
