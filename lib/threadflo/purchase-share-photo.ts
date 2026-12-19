/** Label the exported copy. Keep the saved photograph at its original resolution and aspect ratio. */
export async function stampPurchasePhoto(source: File, code: string): Promise<File> {
  const bitmap = await createImageBitmap(source);
  try {
    const side = Math.max(310, Math.min(1600, Math.max(bitmap.width, bitmap.height)));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Photo sharing is unavailable in this browser.');

    const unit = side / 310;
    ctx.scale(unit, unit);
    ctx.font = '500 13px Manrope, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const rows: string[] = [];
    let row = '';
    for (const char of code) {
      if (row && ctx.measureText(row + char).width > 290) {
        rows.push(row);
        row = '';
      }
      row += char;
    }
    if (row) rows.push(row);

    const labelHeight = rows.length ? 20 + 18 * rows.length : 0;
    const photoHeight = labelHeight ? Math.max(1, 302 - labelHeight) : 310;
    const scale = Math.min(310 / bitmap.width, photoHeight / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    ctx.fillStyle = '#f3f1f4';
    ctx.fillRect(0, 0, 310, 310);
    ctx.drawImage(bitmap, (310 - width) / 2, (photoHeight - height) / 2, width, height);
    if (labelHeight) {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, photoHeight, 310, labelHeight);
      ctx.fillStyle = '#1a1a2e';
      rows.forEach((text, i) => ctx.fillText(text, 155, photoHeight + 19 + 18 * i));
    }
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => result ? resolve(result) : reject(Error('Could not prepare the photo for sharing.')), 'image/jpeg', .92)
    );
    return new File([blob], source.name.replace(/\.[^.]+$/, '.jpg'), {type: 'image/jpeg'});
  } finally {
    bitmap.close();
  }
}
