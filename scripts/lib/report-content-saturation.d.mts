/**
 * report-content-saturation.d.mts — 饱和判据模块的类型声明
 */

export interface DistributionSummary {
    count: number;
    max: number;
    min: number;
    distinct: number;
    atMax: number;
    atMaxRatio: number;
}

export interface SaturationOptions {
    label: string;
    maxValue?: number;
    saturationRatio?: number;
    minDistinct?: number;
}

export interface NumericColumnOptions {
    sectionPattern: string;
    columnLabel: string;
    maxRows?: number;
}

export function describeDistribution(values: number[]): DistributionSummary;
export function checkSaturation(values: number[], options: SaturationOptions): string[];
export function parseNumericColumn(markdown: string, options: NumericColumnOptions): number[];
