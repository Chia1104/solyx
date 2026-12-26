-- Custom SQL migration file, put your code below! --
-- A Taiwan daily bar stored while the exchange was closed was built from the last session's hourly
-- bars, without the exchange's reference, so a series holding one is dropped and fetched again.
-- A listing's few sessions Fugle gives no reference for cost it the same one fetch.
DELETE FROM `candle_series` WHERE `market` = 'TW' AND `interval` = '1d' AND `id` IN (
	SELECT `series_id` FROM `candles` WHERE `reference` IS NULL
);
