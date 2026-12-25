// Generates calibration sheets in the browser (nothing is uploaded) from the same label geometry the workspace uses.
import { buildCalibrationPdf } from "../src/calibration.ts";

for (const button of document.querySelectorAll("[data-calibration]")) {
  button.addEventListener("click", async () => {
    const id = button.dataset.calibration;
    button.disabled = true;
    try {
      const bytes = await buildCalibrationPdf(id);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const link = Object.assign(document.createElement("a"), { href: url, download: `epost-calibration-${id.toLowerCase()}.pdf` });
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally { button.disabled = false; }
  });
}
