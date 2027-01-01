export const RATINGS_UPDATED_EVENT = "zivko:ratings-updated";
export type OrderRatingRecord = Record<string, any>;
export const computeLiveProductRating = (..._args: any[]) => ({ average: 0, count: 0 });
export const getOrderRatingSummary = (..._args: any[]) => ({ average: 0, count: 0 });
export const getProductRatingsList = (..._args: any[]): any[] => [];
export const loadAllOrderRatings = (..._args: any[]): any[] => [];
