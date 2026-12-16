package com.jvtech.gefinc.simulation;

/**
 * Veredito determinístico da simulação de compra ({@code RISK} > {@code CAUTION} > {@code SAFE}).
 */
public enum SimulationVerdict {
  SAFE,
  CAUTION,
  RISK;

  public static SimulationVerdict worst(SimulationVerdict a, SimulationVerdict b) {
    if (a == RISK || b == RISK) {
      return RISK;
    }
    if (a == CAUTION || b == CAUTION) {
      return CAUTION;
    }
    return SAFE;
  }
}
