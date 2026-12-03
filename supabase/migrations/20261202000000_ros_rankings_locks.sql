-- "Lock for editing" on ROS Rankings, mirroring the `locked` flag on the
-- archived per-format rankings: while a creator's ROS list is locked, the
-- public page shows "Rankings in progress" instead of their list (dashboard
-- users still see it). Creator-level, covering all positions, since ROS is
-- one list per creator with no format/week dimension.
CREATE TABLE ros_rankings_locks (
  creator_id text PRIMARY KEY,
  locked boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ros_rankings_locks ENABLE ROW LEVEL SECURITY;
