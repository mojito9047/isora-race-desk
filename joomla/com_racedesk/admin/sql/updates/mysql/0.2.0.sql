-- Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
CREATE TABLE IF NOT EXISTS `#__racedesk_lists` (
  `scheme` varchar(8) NOT NULL,
  `at` bigint NOT NULL,
  `hash` char(40) NOT NULL,
  `src` bigint NOT NULL,
  `body` mediumtext,
  PRIMARY KEY (`scheme`, `at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 DEFAULT COLLATE=utf8mb4_bin;
INSERT IGNORE INTO `#__racedesk_meta` (`k`, `v`) VALUES ('ratenext', 0);
