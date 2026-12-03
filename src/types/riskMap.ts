/** Niveaux de risque, du meilleur au plus grave, et « non évalué » */
export type RiskLevel = "bon" | "surveiller" | "risque" | "danger" | "non_evalue";

/** Un indicateur (eau, végétation, cultures, climat, maladies) ou une culture */
export interface RiskItem {
  key: string;
  label: string;
  level: RiskLevel;
  level_label: string;
  detail: string;
  date: string | null;
  crop_id?: number;
}

export interface RiskParcel {
  parcel_id: number;
  name: string;
  level: RiskLevel;
  level_label: string;
  indicators: RiskItem[];
  crops: RiskItem[];
  geometry: GeoJSON.Polygon | null;
}

/** Réponse de GET /api/risk-map */
export interface RiskMap {
  farm_id: number;
  computed_at: string;
  counts: Record<RiskLevel, number>;
  level_labels: Record<RiskLevel, string>;
  parcels: RiskParcel[];
}

/** Une journée de l'évolution du niveau d'une parcelle */
export interface RiskHistoryDay {
  day: string;
  level: RiskLevel;
  level_label: string;
}