// ย่อรูปในเครื่องผู้จัดก่อนส่ง รูปจากมือถือหลายเมกะไบต์จะเหลือไม่กี่สิบกิโลไบต์
const MAX_SIDE = 640;
const MAX_BYTES = 300000;

export async function shrink(file) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('เปิดรูปนี้ไม่ได้ ลองใช้ไฟล์ JPG หรือ PNG');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; // PNG พื้นใสจะได้ไม่กลายเป็นพื้นดำ
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close();

  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error('รูปใหญ่เกินไป ลองใช้รูปอื่น');
}
