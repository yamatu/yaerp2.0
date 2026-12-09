"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { MoveDiagonal2 } from "lucide-react";
import { encodeCode128B } from "@/lib/code128";
import type { TradeOrder, TradePackingGroup } from "@/types";
import {
  fontCssFor,
  type LabelCustomRow,
  type LabelTableColumn,
  type PackingLabelDesign,
} from "./packingLabelConfig";

export interface PrintableCustomLabel {
  key: string;
  rows: LabelCustomRow[];
  group?: TradePackingGroup;
  cartonNo: number;
  cartonTotal: number;
}

function BarcodeSVG({
  value,
  heightMM,
  color = "#000000",
}: {
  value: string;
  heightMM: number;
  color?: string;
}) {
  const encoded = encodeCode128B(value);
  if (!encoded) return null;
  return (
    <svg
      viewBox={`0 0 ${encoded.modules} 40`}
      preserveAspectRatio="none"
      style={{ width: "100%", height: `${heightMM}mm`, display: "block" }}
      aria-label={`条码 ${value}`}
    >
      {encoded.bars.map((bar) => (
        <rect key={bar.x} x={bar.x} y={0} width={bar.width} height={40} fill={color} />
      ))}
    </svg>
  );
}

function formatQtyNum(value: number): string {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

function buildAutoBannerText(order: TradeOrder | null): string {
  if (!order) return "";
  const country = (order.destination_country || "").trim();
  const customer = (order.customer_name || order.customer_company || "").trim();
  if (country && customer) {
    // Matches the exact compact style "墨西哥Cristian" from the user's packing label photo.
    if (customer.toLowerCase().includes(country.toLowerCase())) return customer;
    return `${country}${customer}`;
  }
  return country || customer || order.order_no;
}

function buildPartCellLines(row: LabelCustomRow, design: PackingLabelDesign): string[] {
  if (row.partDisplay !== undefined && row.partDisplay !== "") {
    return row.partDisplay.split(/\r?\n/);
  }
  const lines: string[] = [];
  const main = (row.sku || row.productName || "").trim();
  if (main) lines.push(main);
  if (
    design.partIncludeProductName &&
    row.productName &&
    row.productName.trim() !== main
  ) {
    lines.push(row.productName.trim());
  }
  if (design.partIncludeSpec && row.specification && row.specification.trim()) {
    lines.push(row.specification.trim());
  }
  return lines.length > 0 ? lines : ["-"];
}

function renderCellContent(
  col: LabelTableColumn,
  row: LabelCustomRow,
  rowIndex: number,
  entry: PrintableCustomLabel,
  design: PackingLabelDesign,
) {
  switch (col.field) {
    case "row_no":
      return <span>{rowIndex + 1}</span>;
    case "part_number": {
      const lines = buildPartCellLines(row, design);
      return (
        <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {lines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
        </div>
      );
    }
    case "sku_only":
      return <span style={{ wordBreak: "break-word" }}>{row.sku || row.productName || "-"}</span>;
    case "product_name":
      return <span style={{ wordBreak: "break-word" }}>{row.productName || "-"}</span>;
    case "specification":
      return <span style={{ wordBreak: "break-word" }}>{row.specification || "-"}</span>;
    case "qty":
      return <span className="tabular-nums">{formatQtyNum(row.quantity)}</span>;
    case "qty_unit":
      return (
        <span className="tabular-nums">
          {formatQtyNum(row.quantity)} {row.unit?.toUpperCase() || ""}
        </span>
      );
    case "unit":
      return <span>{row.unit || "PCS"}</span>;
    case "weight":
      return <span className="tabular-nums">{row.weightKg > 0 ? `${row.weightKg} KG` : "-"}</span>;
    case "carton":
      return (
        <span className="tabular-nums">
          {entry.cartonNo}/{entry.cartonTotal}
        </span>
      );
    case "barcode": {
      const val = (row.sku || row.productName || "").trim();
      return val ? (
        <div style={{ paddingInline: "1mm" }}>
          <BarcodeSVG value={val} heightMM={Math.max(4, design.tableRowMinHeightMM * 0.55)} color={design.textColor} />
        </div>
      ) : (
        <span>-</span>
      );
    }
    case "custom":
      return <span>{row.customText || col.customValue || ""}</span>;
    default:
      return null;
  }
}

export function PackingLabelCanvas({
  order,
  entry,
  design,
  contentScale,
  preview,
  resizable,
  slotIndex,
  onBeginDrag,
  onBeginResize,
}: {
  order: TradeOrder | null;
  entry: PrintableCustomLabel;
  design: PackingLabelDesign;
  contentScale: number;
  preview: boolean;
  resizable: boolean;
  slotIndex: number;
  onBeginDrag?: (event: ReactPointerEvent<HTMLElement>, slotIndex: number) => void;
  onBeginResize?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const s = contentScale || 1;
  const totalWidthPct = Math.max(
    1,
    design.columns.reduce((sum, col) => sum + Math.max(1, col.widthPct), 0),
  );
  const bannerText =
    design.bannerCustomText.trim() !== ""
      ? design.bannerCustomText
      : buildAutoBannerText(order);

  const outerBorderCss =
    design.borderStyle === "none" || design.outerBorderWidthMM <= 0
      ? "none"
      : `${design.outerBorderWidthMM}mm ${design.borderStyle} ${design.borderColor}`;

  const innerBorderCss =
    design.borderStyle === "none" || design.innerBorderWidthMM <= 0
      ? "none"
      : `${design.innerBorderWidthMM}mm ${design.borderStyle === "double" ? "solid" : design.borderStyle} ${design.borderColor}`;

  const destination = [order?.destination_country, order?.destination_port]
    .map((v) => v?.trim())
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join(" · ");

  const group = entry.group;
  const dimensions = design.showDimensions
    ? group
      ? [
          group.length_cm && group.width_cm && group.height_cm
            ? `${group.length_cm}×${group.width_cm}×${group.height_cm} CM`
            : "",
          group.weight_kg ? `G.W. ${group.weight_kg} KG` : "",
        ]
          .filter(Boolean)
          .join("  ")
      : (() => {
          const totalW = entry.rows.reduce((sum, r) => sum + (r.weightKg || 0), 0);
          return totalW > 0 ? `G.W. ${Math.round(totalW * 100) / 100} KG` : "";
        })()
    : "";

  const barcodeValue = (() => {
    if (!design.showBarcode) return "";
    if (design.barcodeTarget === "custom") return design.barcodeCustomValue.trim();
    if (design.barcodeTarget === "first_sku") {
      return (entry.rows[0]?.sku || entry.rows[0]?.productName || order?.order_no || "").trim();
    }
    return (order?.ordoro_order_number || order?.order_no || "").trim();
  })();

  // When the classic table grid is used with banner + table directly joined (like
  // the user's real photo!), render them as one unified outer frame so vertical
  // borders align cleanly with the left column (`国家：` aligns straight above `No.`)!
  const alignBannerWithFirstColumn =
    design.showBanner &&
    design.bannerShowLeftLabel &&
    design.showTable &&
    design.columns.length >= 2 &&
    !design.showMetaStrip;

  const leftBannerPct = alignBannerWithFirstColumn
    ? (Math.max(1, design.columns[0].widthPct) / totalWidthPct) * 100
    : design.bannerLeftWidthPct;

  return (
    <article
      onPointerDown={
        preview && resizable && onBeginDrag
          ? (event) => onBeginDrag(event, slotIndex)
          : undefined
      }
      className={`trade-label-cell relative h-full w-full overflow-hidden ${
        resizable
          ? "touch-none cursor-grab ring-[0.8mm] ring-[#2F567E]/60 ring-offset-[0.6mm] active:cursor-grabbing"
          : ""
      }`}
      style={{
        backgroundColor: design.backgroundColor,
        color: design.textColor,
        padding: `${design.outerPaddingMM}mm`,
        boxSizing: "border-box",
      }}
    >
      <div
        className="flex h-full w-full flex-col overflow-hidden"
        style={{
          border: outerBorderCss,
          borderRadius: `${design.borderRadiusMM}mm`,
          backgroundColor: design.backgroundColor,
        }}
      >
        {/* Top Banner Row (e.g. "国家：" | "墨西哥Cristian") */}
        {design.showBanner && (
          <div
            className="flex shrink-0 items-stretch"
            style={{
              minHeight: `${design.bannerHeightMM}mm`,
              backgroundColor: design.bannerBgColor,
              color: design.bannerTextColor,
              borderBottom: design.showMetaStrip || design.showTable || design.showBarcode || design.showFooter ? innerBorderCss : "none",
              fontFamily: fontCssFor(design.bannerFont),
            }}
          >
            {design.bannerShowLeftLabel && (
              <div
                className="flex shrink-0 items-center justify-center px-[1.5mm]"
                style={{
                  width: `${leftBannerPct}%`,
                  borderRight: innerBorderCss,
                  fontSize: `${design.bannerLabelFontMM * s}mm`,
                  lineHeight: 1.15,
                  textAlign: "center",
                }}
              >
                {design.bannerLeftLabel}
              </div>
            )}
            <div
              className="flex min-w-0 flex-1 items-center px-[2mm]"
              style={{
                justifyContent:
                  design.bannerAlign === "left"
                    ? "flex-start"
                    : design.bannerAlign === "right"
                      ? "flex-end"
                      : "center",
                textAlign: design.bannerAlign,
                fontSize: `${design.bannerValueFontMM * s}mm`,
                fontWeight: design.bannerValueBold ? 700 : 400,
                lineHeight: 1.12,
                wordBreak: "break-word",
              }}
            >
              {bannerText}
            </div>
          </div>
        )}

        {/* Optional Meta Strip (PO / C/NO / Date / Destination) */}
        {design.showMetaStrip && (
          <div
            className="flex shrink-0 flex-wrap items-center justify-between gap-x-[3mm] gap-y-[0.5mm] px-[2.2mm] py-[1.2mm]"
            style={{
              borderBottom: design.showTable || design.showBarcode || design.showFooter ? innerBorderCss : "none",
              fontSize: `${design.metaFontMM * s}mm`,
              fontFamily: fontCssFor(design.tableHeaderFont),
              lineHeight: 1.2,
            }}
          >
            <div className="flex flex-wrap items-center gap-x-[3mm]">
              {design.showOrderNo && order?.order_no && (
                <span>
                  <strong>PO:</strong> {order.order_no}
                </span>
              )}
              {design.showDestination && destination && (
                <span>
                  <strong>TO:</strong> {destination}
                </span>
              )}
              {design.showShipDate && (
                <span>
                  <strong>DATE:</strong>{" "}
                  {(order?.deal_date || new Date().toISOString()).slice(0, 10)}
                </span>
              )}
            </div>
            {design.showCartonNo && (
              <span className="font-bold tabular-nums">
                C/NO: {entry.cartonNo}/{entry.cartonTotal}
              </span>
            )}
          </div>
        )}

        {/* Main Customizable Grid Table */}
        {design.showTable && design.columns.length > 0 && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <table
              className="h-full w-full border-collapse"
              style={{ tableLayout: "fixed" }}
            >
              <colgroup>
                {design.columns.map((col) => (
                  <col
                    key={col.id}
                    style={{ width: `${(Math.max(1, col.widthPct) / totalWidthPct) * 100}%` }}
                  />
                ))}
              </colgroup>
              {design.showTableHeader && (
                <thead>
                  <tr
                    style={{
                      height: `${design.tableHeaderHeightMM}mm`,
                      backgroundColor: design.tableHeaderBgColor,
                      color: design.tableHeaderTextColor,
                      fontFamily: fontCssFor(design.tableHeaderFont),
                      fontSize: `${design.tableHeaderFontMM * s}mm`,
                      fontWeight: design.tableHeaderBold ? 700 : 400,
                    }}
                  >
                    {design.columns.map((col, colIndex) => (
                      <th
                        key={col.id}
                        style={{
                          textAlign: col.align,
                          verticalAlign: "middle",
                          padding: "0.8mm 1.5mm",
                          borderBottom: innerBorderCss,
                          borderRight: colIndex < design.columns.length - 1 ? innerBorderCss : "none",
                          lineHeight: 1.15,
                        }}
                      >
                        {col.header}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody
                style={{
                  fontFamily: fontCssFor(design.tableBodyFont),
                  fontSize: `${design.tableBodyFontMM * s}mm`,
                  fontWeight: design.tableBodyBold ? 600 : 400,
                  lineHeight: design.tableBodyLineHeight,
                }}
              >
                {entry.rows.map((row, rowIndex) => (
                  <tr
                    key={`${row.id}-${rowIndex}`}
                    style={{
                      height: `${design.tableRowMinHeightMM}mm`,
                    }}
                  >
                    {design.columns.map((col, colIndex) => (
                      <td
                        key={col.id}
                        style={{
                          textAlign: col.align,
                          verticalAlign: "middle",
                          padding: "1mm 1.6mm",
                          fontWeight:
                            col.bold !== undefined
                              ? col.bold
                                ? 600
                                : 400
                              : design.tableBodyBold
                                ? 600
                                : 400,
                          borderBottom:
                            rowIndex < entry.rows.length - 1 || design.showBarcode || design.showFooter
                              ? innerBorderCss
                              : "none",
                          borderRight: colIndex < design.columns.length - 1 ? innerBorderCss : "none",
                        }}
                      >
                        {renderCellContent(col, row, rowIndex, entry, design)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Optional Barcode Strip */}
        {design.showBarcode && barcodeValue && (
          <div
            className="shrink-0 px-[3mm] py-[1.4mm]"
            style={{
              borderBottom: design.showFooter ? innerBorderCss : "none",
            }}
          >
            <BarcodeSVG
              value={barcodeValue}
              heightMM={design.barcodeHeightMM}
              color={design.textColor}
            />
            <div
              className="mt-[0.5mm] text-center font-mono font-semibold"
              style={{ fontSize: `${Math.max(2.3, design.metaFontMM * 0.85 * s)}mm`, lineHeight: 1 }}
            >
              {barcodeValue}
            </div>
          </div>
        )}

        {/* Optional Footer Strip */}
        {design.showFooter && (design.footerLeftText || design.footerRightText || dimensions) && (
          <div
            className="flex shrink-0 items-center justify-between gap-[2mm] px-[2.2mm] py-[1.2mm]"
            style={{
              fontFamily: fontCssFor(design.footerFont),
              fontSize: `${design.footerFontMM * s}mm`,
              lineHeight: 1.2,
              textAlign: design.footerAlign,
            }}
          >
            <span className="truncate font-semibold">
              {[design.footerLeftText, dimensions].filter(Boolean).join("  ·  ")}
            </span>
            {design.footerRightText && (
              <span className="shrink-0 font-semibold">{design.footerRightText}</span>
            )}
          </div>
        )}
      </div>

      {preview && resizable && onBeginResize && (
        <button
          type="button"
          onPointerDown={onBeginResize}
          className="absolute bottom-0 right-0 z-20 flex h-[7mm] w-[7mm] touch-none items-center justify-center border-l border-t border-[#2F567E] bg-[#2F567E] text-white shadow-sm hover:bg-[#254566]"
          title="拖动调整标签宽高；按住 Shift 等比例缩放"
          aria-label="拖动调整标签大小"
        >
          <MoveDiagonal2 className="h-[3.5mm] w-[3.5mm]" />
        </button>
      )}
    </article>
  );
}
