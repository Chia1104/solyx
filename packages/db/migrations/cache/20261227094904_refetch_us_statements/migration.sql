-- Custom SQL migration file, put your code below! --
-- Longbridge's statements kept without the day whose shares their EPS counts would stand on the
-- shares of their filing, so each is dropped and fetched again.
DELETE FROM `kept_answers` WHERE `scope` = 'fundamentals:statements' AND `key` LIKE 'longbridge:%';
