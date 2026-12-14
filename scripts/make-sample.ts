// Zips samples/sales-report into samples/sales-report.zip, ready to upload.
import AdmZip from "adm-zip";
import path from "node:path";

export function buildSampleZip(): Buffer {
  const zip = new AdmZip();
  zip.addLocalFolder(path.resolve("samples/sales-report"), "sales-report");
  return zip.toBuffer();
}

if (process.argv[1]?.endsWith("make-sample.ts")) {
  new AdmZip(buildSampleZip()).writeZip(path.resolve("samples/sales-report.zip"));
  console.log("Wrote samples/sales-report.zip");
}
