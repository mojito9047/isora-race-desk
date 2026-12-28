-- Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
-- Everything the app holds is a document: seasons, races, boats, entries, what competitors sent and what is published.
-- Uninstalling leaves these tables in place, so a season's entries cannot be lost by accident.
CREATE TABLE IF NOT EXISTS `#__racedesk_docs` (
  `col` varchar(20) NOT NULL,
  `id` varchar(120) NOT NULL,
  `rev` bigint NOT NULL,
  `gone` smallint NOT NULL DEFAULT 0,
  `body` mediumtext,
  PRIMARY KEY (`col`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;

-- Who sails with whom. user_id is 'j' and the Joomla user's number.
CREATE TABLE IF NOT EXISTS `#__racedesk_crew` (
  `id` varchar(24) NOT NULL,
  `owner` varchar(24) NOT NULL,
  `bid` varchar(60) NOT NULL,
  `user_id` varchar(24) NOT NULL DEFAULT '',
  `name` varchar(190) NOT NULL,
  `email` varchar(190) NOT NULL DEFAULT '',
  `hash` char(64) NOT NULL DEFAULT '',
  `expires` bigint NOT NULL DEFAULT 0,
  `joined` bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;

-- Payments started with PayPal.
CREATE TABLE IF NOT EXISTS `#__racedesk_pay` (
  `id` varchar(40) NOT NULL,
  `owner` varchar(24) NOT NULL,
  `sid` varchar(60) NOT NULL,
  `bid` varchar(60) NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `currency` char(3) NOT NULL,
  `mode` varchar(8) NOT NULL,
  `status` varchar(12) NOT NULL,
  `created` bigint NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;

-- Copies of the published IRC and YTC lists, kept for 60 days. src is the time of the copy that holds the same text.
CREATE TABLE IF NOT EXISTS `#__racedesk_lists` (
  `scheme` varchar(8) NOT NULL,
  `at` bigint NOT NULL,
  `hash` char(40) NOT NULL,
  `src` bigint NOT NULL,
  `body` mediumtext,
  PRIMARY KEY (`scheme`, `at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `#__racedesk_tries` (
  `k` char(64) NOT NULL,
  `at` bigint NOT NULL,
  KEY `idx_k` (`k`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `#__racedesk_meta` (
  `k` varchar(20) NOT NULL,
  `v` bigint NOT NULL,
  PRIMARY KEY (`k`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;

INSERT IGNORE INTO `#__racedesk_meta` (`k`, `v`) VALUES ('rev', 0), ('crew', 1), ('pay', 1), ('ratenext', 0);
