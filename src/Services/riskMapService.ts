import { api } from "./api";
import type { RiskHistoryDay, RiskMap } from "../types/riskMap";

// Correspond à app/api/routes/risk_map.py, monté sous /api
export const riskMapService = {
  /** Niveau de risque de chaque parcelle d'une ferme, avec son contour et son détail */
  map: (farmId: number): Promise<RiskMap> => api.get<RiskMap>(`/api/risk-map?farm_id=${farmId}`),

  /** Évolution du niveau d'une parcelle, jour par jour */
  history: (parcelId: number, days = 84): Promise<RiskHistoryDay[]> =>
    api.get<RiskHistoryDay[]>(`/api/parcels/${parcelId}/risk-history?days=${days}`),
};