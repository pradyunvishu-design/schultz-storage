-- Seed only the catalog copy that already exists on the public website.
-- IMPORTANT: no physical units, quantities or prices are seeded. The owner
-- enters real inventory, or imports it from CSV, in Storage Units.

insert into public.storage_categories (id, name, slug, description, sort_order) values
  ('commercial', 'Commercial Warehouse', 'commercial', 'Enclosed 14-foot-wide warehouse units with power and roll-up doors.', 1),
  ('boat-rv', 'Enclosed Boat & RV', 'boat-rv', 'Tall enclosed units for boats, motorhomes, travel trailers and campers.', 2),
  ('vault', 'Self Storage Vaults', 'vault', 'Drive-up 8 by 20 foot vaults for household goods and business records.', 3),
  ('parking', 'Open Parking', 'parking', 'Outside spots for vehicles up to 40 feet long.', 4)
on conflict (id) do nothing;

insert into public.unit_types (
  id, category_id, name, dims, width_ft, depths_ft, area_label, contents, specs, fit,
  photo_src, photo_alt, is_open, default_monthly_price_cents, sort_order
) values
  ('commercial-40', 'commercial', 'Commercial Warehouse', '14'' × 40''', 14, '{40}', '560 sq ft', 'van',
   '[["Door","12''W × 14''H roll-up"],["Power","Lights and electricity"],["Floor","Concrete"]]',
   'Contractors and trades, a work truck plus racking, tools and stock', null, null, false, null, 1),
  ('commercial-30', 'commercial', 'Commercial Warehouse', '14'' × 30'' or 35''', 14, '{30,35}', '420 to 490 sq ft', 'pallets',
   '[["Door","12''W × 14''H roll-up"],["Power","Lights and electricity"],["Floor","Concrete"]]',
   'Online sellers, inventory overflow, equipment and job materials', null, null, false, null, 2),
  ('commercial-45', 'commercial', 'Commercial Warehouse', '14'' × 45'' or 50''', 14, '{45,50}', '630 to 700 sq ft', 'trailer',
   '[["Door","12''W × 14''H roll-up"],["Power","Lights and electricity"],["Floor","Concrete"]]',
   'Landscapers and crews with a truck, a trailer and equipment', null, null, false, null, 3),
  ('commercial-80', 'commercial', 'Commercial Warehouse', '14'' × 80''', 14, '{80}', '1,120 sq ft', 'fleet',
   '[["Door","12''W × 14''H roll-up"],["Power","Lights and electricity"],["Floor","Concrete"]]',
   'Growing operations, several vehicles or bulk inventory', null, null, false, null, 4),
  ('boat-rv-40', 'boat-rv', 'Enclosed Boat & RV', '14'' × 30'' to 40''', 14, '{30,35,40}', '420 to 560 sq ft', 'boat',
   '[["Door","12''W × 14''H roll-up"],["Power","Lights and electricity"],["Floor","Concrete"]]',
   'Boats on trailers, travel trailers and camper vans', '/images/enclosed-boat-800.webp',
   'Pickup backing a center console boat into an enclosed unit', false, null, 5),
  ('boat-rv-80', 'boat-rv', 'Enclosed Boat & RV', '14'' × 45'' to 80''', 14, '{45,50,80}', '630 to 1,120 sq ft', 'rv',
   '[["Door","12''W × 14''H roll-up"],["Power","Lights and electricity"],["Floor","Concrete"]]',
   'Motorhomes, fifth wheels and large boats with the tow vehicle', '/images/unit-row-800.webp',
   'Row of enclosed units with tall green roll-up doors', false, null, 6),
  ('vault', 'vault', 'Self Storage Vault', '8'' × 20''', 8, '{20}', '160 sq ft', 'household',
   '[["Interior","8''W × 8''H × 20''L"],["Access","24/7 gate"]]',
   'Household items, furniture, seasonal goods, tools and business records', '/images/vaults-900.webp',
   'White self storage vaults on the Schultz Storage property', false, null, 7),
  ('parking', 'parking', 'Open Parking', 'Up to 40'' long', 12, '{40}', 'Outside spot', 'rv',
   '[["Clearance","Open air, no height limit"],["Lanes","Wide, easy to maneuver"],["Access","24/7 gate"]]',
   'Boats, RVs, trailers, cars and commercial trucks', '/images/open-parking-700.webp',
   'Motorhomes and travel trailers parked in outside spots', true, null, 8)
on conflict (id) do nothing;

select public.refresh_public_availability();
