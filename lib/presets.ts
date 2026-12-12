import type { ScanInput } from "./types";

export const PRESETS = {
  stanley: {
    brandName: "Stanley",
    officialUrl: "https://www.stanley1913.com/products/adventure-quencher-travel-tumbler-40-oz",
    productName: "Quencher H2.0 FlowState Tumbler 40 oz",
    officialPrice: 50,
    currency: "USD",
  },
} satisfies Record<string, ScanInput>;
