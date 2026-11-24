# Receipt font instances

`Manrope-Receipt-Regular.ttf` (400) and `Manrope-Receipt-SemiBold.ttf` (600)
are deterministic static instances of the existing `Manrope-VariableFont.ttf`.
They remain covered by the adjacent `Manrope-OFL.txt`. No font was downloaded
or substituted; the application continues to use the original variable font.

## Approved packaging exception

On 24 November 2026, the owner explicitly approved including these two generated
400/600 Manrope files despite the handoff's general prohibition on adding font
binaries. This exception covers only the two receipt instances above. It does
not authorize new font downloads, unrelated font binaries, or changes to the
application's UI typeface. Keep `Manrope-OFL.txt` with the distributed assets.

Source SHA-256: `3ae11c49db0455a3cc33e37d380f20fdb8c7f8b41dc07625c177e3d87a9d6ae6`.
The Regular instance SHA-256 is
`198559b868cc36b60b568940fa68828f0090f35b5138ffa4f1c9c1c429572ead`;
the SemiBold instance SHA-256 is
`9e3098762731a8e3793f6d6115df57ddcbacd8dda9b130e212cdacb03a2af0e2`.

PDF readers otherwise use the source font's default200 axis, regardless of
the browser's CSS weight. Regenerate with the installed fontTools CLI:

```sh
fonttools varLib.instancer public/fonts/threadflo/Manrope-VariableFont.ttf wght=400 --update-name-table --no-recalc-timestamp -o public/fonts/threadflo/Manrope-Receipt-Regular.ttf
fonttools varLib.instancer public/fonts/threadflo/Manrope-VariableFont.ttf wght=600 --update-name-table --no-recalc-timestamp -o public/fonts/threadflo/Manrope-Receipt-SemiBold.ttf
```

Keep full embedding: the installed PDF/fontkit subset path dropped composite
outlines in rendered receipts even when text extraction appeared correct.
