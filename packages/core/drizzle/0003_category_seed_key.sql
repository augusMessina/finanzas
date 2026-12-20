ALTER TABLE `categories` ADD `seed_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `categories_seed_key_unique` ON `categories` (`seed_key`);--> statement-breakpoint
-- Databases from before this migration were seeded in Spanish.
UPDATE `categories` SET `seed_key` = CASE `name`
  WHEN 'Supermercado' THEN 'groceries'
  WHEN 'Vivienda/Alquiler' THEN 'housing'
  WHEN 'Suministros' THEN 'utilities'
  WHEN 'Restaurantes' THEN 'restaurants'
  WHEN 'Transporte' THEN 'transport'
  WHEN 'Viajes' THEN 'travel'
  WHEN 'Suscripciones' THEN 'subscriptions'
  WHEN 'Salud' THEN 'health'
  WHEN 'Seguros' THEN 'insurance'
  WHEN 'Ocio' THEN 'leisure'
  WHEN 'Compras' THEN 'shopping'
  WHEN 'Efectivo' THEN 'cash'
  WHEN 'Bizum' THEN 'bizum'
  WHEN 'Comisiones' THEN 'fees'
  WHEN 'Impuestos' THEN 'taxes'
  WHEN 'Nómina' THEN 'salary'
  WHEN 'Intereses' THEN 'interest'
  WHEN 'Otros ingresos' THEN 'otherIncome'
  WHEN 'Otros' THEN 'other'
END
WHERE `name` IN ('Supermercado', 'Vivienda/Alquiler', 'Suministros', 'Restaurantes', 'Transporte', 'Viajes', 'Suscripciones', 'Salud', 'Seguros', 'Ocio', 'Compras', 'Efectivo', 'Bizum', 'Comisiones', 'Impuestos', 'Nómina', 'Intereses', 'Otros ingresos', 'Otros');
