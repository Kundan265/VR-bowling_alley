"""
generate_assets.py — Procedural Blender asset pipeline for the VR Bowling Alley.

Run headless:
    /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/generate_assets.py

Outputs (relative to project root):
    assets/models/pin.glb
    assets/models/ball.glb
    assets/models/ball_return.glb
    assets/models/alley.glb        # procedurally generated bowling alley building
    assets/models/chair.glb        # bowling alley chair

This single script covers:
  * Custom 3D Asset #1 — Bowling pin (profile-revolved with red neck stripe)
  * Custom 3D Asset #2 — Ball return machine (terminal + rack, beveled)
  * Custom 3D Asset #3 — Bowling alley chair (seat, backrest, legs)
  * Bowling ball (sphere + boolean finger holes, marbled material)
  * Cat A "Procedural Generation" feature — full alley building (lanes, gutters,
    arrow markers, dot spots, walls, ceiling, parameterized N_LANES/LANE_LENGTH)
    with SPACE THEME interior

All units are meters. Real bowling pin = 0.381 m tall; lane = 18.288 m long.
"""

import bpy
import bmesh
import math
import os
import sys

# ---------------------------------------------------------------------------
# Tunable parameters (Procedural Generation feature)
# ---------------------------------------------------------------------------
LANE_LENGTH = 19.5
LANE_WIDTH = 1.05
GUTTER_WIDTH = 0.23
APPROACH_LENGTH = 6.0
N_LANES = 3
WALL_HEIGHT = 5.5
BUILDING_PADDING = 3.5

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
MODELS_DIR = os.path.join(PROJECT_ROOT, "assets", "models")
BLENDER_DIR = SCRIPT_DIR

os.makedirs(MODELS_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def reset_scene():
    """Wipe everything so each asset starts from a clean scene."""
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in list(bpy.data.meshes):
        bpy.data.meshes.remove(block)
    for block in list(bpy.data.materials):
        bpy.data.materials.remove(block)
    for block in list(bpy.data.curves):
        bpy.data.curves.remove(block)
    for block in list(bpy.data.images):
        if block.users == 0:
            bpy.data.images.remove(block)


def make_material(name, base_color, roughness=0.4, metallic=0.0, emission_color=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission_color and emission_strength > 0:
            bsdf.inputs["Emission Color"].default_value = (*emission_color, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def export_glb(obj_or_collection, filename):
    """Select object(s) and export as glTF binary."""
    out = os.path.join(MODELS_DIR, filename)
    bpy.ops.object.select_all(action="DESELECT")
    if isinstance(obj_or_collection, list):
        for o in obj_or_collection:
            o.select_set(True)
        if obj_or_collection:
            bpy.context.view_layer.objects.active = obj_or_collection[0]
    else:
        obj_or_collection.select_set(True)
        bpy.context.view_layer.objects.active = obj_or_collection
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )
    print(f"  -> wrote {out}")


def save_blend(name):
    out = os.path.join(BLENDER_DIR, name)
    bpy.ops.wm.save_as_mainfile(filepath=out)
    print(f"  -> wrote {out}")


# ---------------------------------------------------------------------------
# 1) Bowling Pin — profile revolution
# ---------------------------------------------------------------------------
def build_pin():
    print("[1/5] Building bowling pin...")
    reset_scene()

    profile = [
        (0.000, 0.050),
        (0.020, 0.058),
        (0.060, 0.060),
        (0.110, 0.054),
        (0.160, 0.040),
        (0.200, 0.030),
        (0.230, 0.028),
        (0.260, 0.034),
        (0.310, 0.040),
        (0.355, 0.034),
        (0.381, 0.000),
    ]

    mesh = bpy.data.meshes.new("PinMesh")
    bm = bmesh.new()

    segments = 32
    rings = []
    for (z, r) in profile:
        ring = []
        for i in range(segments):
            angle = (i / segments) * math.tau
            v = bm.verts.new((r * math.cos(angle), r * math.sin(angle), z))
            ring.append(v)
        rings.append(ring)
    bm.verts.ensure_lookup_table()

    for i in range(len(rings) - 1):
        a = rings[i]
        b = rings[i + 1]
        for j in range(segments):
            j2 = (j + 1) % segments
            try:
                bm.faces.new([a[j], a[j2], b[j2], b[j]])
            except ValueError:
                pass

    try:
        bm.faces.new(rings[0][::-1])
    except ValueError:
        pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    pin = bpy.data.objects.new("BowlingPin", mesh)
    bpy.context.collection.objects.link(pin)
    bpy.context.view_layer.objects.active = pin
    pin.select_set(True)

    bpy.ops.object.shade_smooth()

    white = make_material("PinWhite", (0.96, 0.96, 0.94), roughness=0.25)
    red = make_material("PinRed", (0.85, 0.05, 0.05), roughness=0.30)
    pin.data.materials.append(white)
    pin.data.materials.append(red)

    for poly in pin.data.polygons:
        cz = sum(pin.data.vertices[v].co.z for v in poly.vertices) / len(poly.vertices)
        if 0.205 <= cz <= 0.245:
            poly.material_index = 1
        else:
            poly.material_index = 0

    export_glb(pin, "pin.glb")
    save_blend("pin.blend")


# ---------------------------------------------------------------------------
# 2) Bowling Ball — sphere + boolean finger holes
# ---------------------------------------------------------------------------
def build_ball():
    print("[2/5] Building bowling ball...")
    reset_scene()

    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.108, segments=48, ring_count=24, location=(0, 0, 0))
    ball = bpy.context.active_object
    ball.name = "BowlingBall"
    bpy.ops.object.shade_smooth()

    holes = []
    hole_offsets = [(-0.025, 0.0), (0.0, 0.025), (0.025, 0.0)]
    for (dx, dy) in hole_offsets:
        bpy.ops.mesh.primitive_cylinder_add(
            radius=0.011,
            depth=0.10,
            location=(dx, dy, 0.07),
        )
        c = bpy.context.active_object
        holes.append(c)

    for h in holes:
        bool_mod = ball.modifiers.new(name=f"Cut_{h.name}", type="BOOLEAN")
        bool_mod.operation = "DIFFERENCE"
        bool_mod.object = h
        bpy.context.view_layer.objects.active = ball
        bpy.ops.object.modifier_apply(modifier=bool_mod.name)

    for h in holes:
        bpy.data.objects.remove(h, do_unlink=True)

    marble = make_material("BallMarble", (0.05, 0.10, 0.55), roughness=0.15, metallic=0.1)
    assign_material(ball, marble)

    export_glb(ball, "ball.glb")
    save_blend("ball.blend")


# ---------------------------------------------------------------------------
# 3) Ball Return Machine — terminal base + holding rack
# ---------------------------------------------------------------------------
def build_ball_return():
    print("[3/5] Building ball return machine...")
    reset_scene()

    parts = []

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.4))
    base = bpy.context.active_object
    base.name = "ReturnBase"
    base.scale = (0.9, 1.4, 0.4)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = base.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.04
    bevel.segments = 4
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.modifier_apply(modifier="Bevel")
    bpy.ops.object.shade_smooth()
    parts.append(base)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.85))
    rack = bpy.context.active_object
    rack.name = "ReturnRack"
    rack.scale = (0.7, 1.2, 0.06)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel2 = rack.modifiers.new("Bevel", "BEVEL")
    bevel2.width = 0.02
    bevel2.segments = 3
    bpy.context.view_layer.objects.active = rack
    bpy.ops.object.modifier_apply(modifier="Bevel")
    parts.append(rack)

    for sign in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sign * 0.32, 0, 0.95))
        rail = bpy.context.active_object
        rail.name = f"ReturnRail_{sign}"
        rail.scale = (0.05, 1.15, 0.10)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        parts.append(rail)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.72, 0.55))
    panel = bpy.context.active_object
    panel.name = "ReturnPanel"
    panel.scale = (0.7, 0.02, 0.30)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    parts.append(panel)

    metal = make_material("ReturnMetal", (0.18, 0.20, 0.28), roughness=0.30, metallic=0.8)
    plastic = make_material("ReturnPlastic", (0.0, 0.8, 0.9), roughness=0.3,
                            emission_color=(0.0, 0.8, 0.9), emission_strength=0.3)
    assign_material(base, metal)
    assign_material(rack, metal)
    for p in parts[2:4]:
        assign_material(p, metal)
    assign_material(panel, plastic)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = "BallReturnMachine"

    export_glb(joined, "ball_return.glb")
    save_blend("ball_return.blend")


# ---------------------------------------------------------------------------
# 4) Bowling Alley Chair — seat + backrest + legs + armrests
# ---------------------------------------------------------------------------
def build_chair():
    print("[4/5] Building bowling alley chair...")
    reset_scene()

    parts = []

    seat_mat = make_material("ChairSeat", (0.08, 0.08, 0.15), roughness=0.6, metallic=0.0)
    frame_mat = make_material("ChairFrame", (0.22, 0.24, 0.30), roughness=0.3, metallic=0.8)

    SEAT_H = 0.45
    SEAT_THICK = 0.05
    LEG_H = SEAT_H

    # 4 legs — from ground (z=0) up to the seat
    leg_positions = [
        (-0.18, -0.18),
        (0.18, -0.18),
        (-0.18, 0.18),
        (0.18, 0.18),
    ]
    for i, (lx, ly) in enumerate(leg_positions):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.02, depth=LEG_H, location=(lx, ly, LEG_H / 2))
        leg = bpy.context.active_object
        leg.name = f"Leg_{i}"
        assign_material(leg, frame_mat)
        parts.append(leg)

    # Cross braces between legs for rigidity
    for bz in [0.10, 0.30]:
        bpy.ops.mesh.primitive_cylinder_add(radius=0.012, depth=0.36, location=(0, 0.18, bz))
        brace = bpy.context.active_object
        brace.name = f"FrontBrace_{int(bz*100)}"
        brace.rotation_euler.y = math.radians(90)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        assign_material(brace, frame_mat)
        parts.append(brace)

    # Side braces
    for sign in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.012, depth=0.36, location=(sign * 0.18, 0, 0.15))
        sbrace = bpy.context.active_object
        sbrace.name = f"SideBrace_{sign}"
        sbrace.rotation_euler.x = math.radians(90)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        assign_material(sbrace, frame_mat)
        parts.append(sbrace)

    # Seat cushion — sits right on top of legs
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, SEAT_H + SEAT_THICK / 2))
    seat = bpy.context.active_object
    seat.name = "Seat"
    seat.scale = (0.44, 0.44, SEAT_THICK)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel_s = seat.modifiers.new("Bevel", "BEVEL")
    bevel_s.width = 0.015
    bevel_s.segments = 2
    bpy.context.view_layer.objects.active = seat
    bpy.ops.object.modifier_apply(modifier="Bevel")
    bpy.ops.object.shade_smooth()
    assign_material(seat, seat_mat)
    parts.append(seat)

    # Backrest — two vertical posts from seat up + a back panel connecting them
    BACK_BOTTOM = SEAT_H + SEAT_THICK
    BACK_H = 0.40
    for sign in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(
            radius=0.02, depth=BACK_H,
            location=(sign * 0.18, -0.18, BACK_BOTTOM + BACK_H / 2))
        post = bpy.context.active_object
        post.name = f"BackPost_{sign}"
        assign_material(post, frame_mat)
        parts.append(post)

    # Back panel connecting the two posts
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.18, BACK_BOTTOM + BACK_H * 0.55))
    back = bpy.context.active_object
    back.name = "Backrest"
    back.scale = (0.40, 0.03, BACK_H * 0.7)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel_b = back.modifiers.new("Bevel", "BEVEL")
    bevel_b.width = 0.01
    bevel_b.segments = 2
    bpy.context.view_layer.objects.active = back
    bpy.ops.object.modifier_apply(modifier="Bevel")
    bpy.ops.object.shade_smooth()
    assign_material(back, seat_mat)
    parts.append(back)

    # Armrests — connect from back posts forward, resting at seat height + a bit
    ARM_Y = SEAT_H + SEAT_THICK + 0.12
    for sign in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sign * 0.20, 0.0, ARM_Y))
        arm = bpy.context.active_object
        arm.name = f"Armrest_{sign}"
        arm.scale = (0.03, 0.34, 0.025)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        assign_material(arm, frame_mat)
        parts.append(arm)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    chair = bpy.context.active_object
    chair.name = "BowlingChair"

    export_glb(chair, "chair.glb")
    save_blend("chair.blend")


# ---------------------------------------------------------------------------
# 5) Procedural Alley Building — Cat A: Procedural Generation
#    SPACE THEME: dark navy walls, chrome accents, neon trim
# ---------------------------------------------------------------------------
def build_alley():
    print(f"[5/5] Procedurally generating space-themed alley ({N_LANES} lanes x {LANE_LENGTH} m)...")
    reset_scene()

    parts = []

    wood = make_material("LaneWood", (0.65, 0.42, 0.22), roughness=0.25)
    gutter_mat = make_material("Gutter", (0.04, 0.04, 0.06), roughness=0.5, metallic=0.3)
    floor_mat = make_material("Floor", (0.06, 0.06, 0.08), roughness=0.7, metallic=0.1)
    wall_mat = make_material("Wall", (0.03, 0.03, 0.10), roughness=0.5, metallic=0.2)
    ceiling_mat = make_material("Ceiling", (0.02, 0.02, 0.04), roughness=0.9)
    arrow_mat = make_material("Arrow", (0.20, 0.14, 0.08), roughness=0.4)
    line_mat = make_material("FoulLine", (0.9, 0.05, 0.05), roughness=0.3,
                             emission_color=(1.0, 0.1, 0.1), emission_strength=0.5)

    neon_cyan = make_material("NeonCyan", (0.0, 0.9, 1.0), roughness=0.2, metallic=0.3,
                              emission_color=(0.0, 0.9, 1.0), emission_strength=3.0)
    neon_purple = make_material("NeonPurple", (0.6, 0.0, 1.0), roughness=0.2, metallic=0.3,
                                emission_color=(0.6, 0.0, 1.0), emission_strength=2.5)
    chrome_mat = make_material("Chrome", (0.7, 0.72, 0.75), roughness=0.1, metallic=0.95)
    panel_mat = make_material("WallPanel", (0.05, 0.05, 0.14), roughness=0.4, metallic=0.4)

    bay_width = LANE_WIDTH + 2 * GUTTER_WIDTH
    total_width = N_LANES * bay_width

    def add_box(name, location, scale, mat):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=location)
        o = bpy.context.active_object
        o.name = name
        o.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        assign_material(o, mat)
        parts.append(o)
        return o

    # Building floor (the approach area + beyond)
    add_box(
        "Floor",
        location=(0, -(APPROACH_LENGTH * 0.5 + 0.5), -0.05),
        scale=(total_width + BUILDING_PADDING * 2, APPROACH_LENGTH + 1.0, 0.1),
        mat=floor_mat,
    )

    for lane_idx in range(N_LANES):
        x_center = (lane_idx - (N_LANES - 1) / 2) * bay_width

        # Lane plank surface
        add_box(
            f"Lane_{lane_idx}",
            location=(x_center, LANE_LENGTH * 0.5, 0.0),
            scale=(LANE_WIDTH, LANE_LENGTH, 0.02),
            mat=wood,
        )

        # Two gutters
        for sign in (-1, 1):
            add_box(
                f"Gutter_{lane_idx}_{sign}",
                location=(x_center + sign * (LANE_WIDTH * 0.5 + GUTTER_WIDTH * 0.5), LANE_LENGTH * 0.5, -0.02),
                scale=(GUTTER_WIDTH, LANE_LENGTH, 0.06),
                mat=gutter_mat,
            )

        # Foul line — thin glowing red strip at z=0
        add_box(
            f"FoulLine_{lane_idx}",
            location=(x_center, 0.05, 0.011),
            scale=(LANE_WIDTH, 0.04, 0.005),
            mat=line_mat,
        )

        # Aiming arrows
        for i, t in enumerate([-0.18, -0.12, -0.06, 0.0, 0.06, 0.12, 0.18]):
            add_box(
                f"Arrow_{lane_idx}_{i}",
                location=(x_center + t, 4.5, 0.012),
                scale=(0.04, 0.18, 0.003),
                mat=arrow_mat,
            )

        # Spot dots near the foul line
        for i, t in enumerate([-0.20, -0.10, 0.0, 0.10, 0.20]):
            add_box(
                f"Dot_{lane_idx}_{i}",
                location=(x_center + t, 1.8, 0.012),
                scale=(0.04, 0.04, 0.003),
                mat=arrow_mat,
            )

        # Neon lane edge strips (cyan glow along each lane edge)
        for sign in (-1, 1):
            edge_x = x_center + sign * (LANE_WIDTH * 0.5 + 0.01)
            add_box(
                f"NeonEdge_{lane_idx}_{sign}",
                location=(edge_x, LANE_LENGTH * 0.5, 0.005),
                scale=(0.02, LANE_LENGTH, 0.005),
                mat=neon_cyan,
            )

        # Chrome divider pillars between lanes
        if lane_idx < N_LANES - 1:
            pillar_x = x_center + bay_width * 0.5
            for pz in [0.0, LANE_LENGTH * 0.33, LANE_LENGTH * 0.66, LANE_LENGTH]:
                add_box(
                    f"Pillar_{lane_idx}_{int(pz*10)}",
                    location=(pillar_x, pz, WALL_HEIGHT * 0.5),
                    scale=(0.08, 0.08, WALL_HEIGHT),
                    mat=chrome_mat,
                )

    # Building shell
    half_w = total_width * 0.5 + BUILDING_PADDING
    front_y = -(APPROACH_LENGTH + 1.0)
    back_y = LANE_LENGTH + 2.0

    # Back wall
    add_box(
        "BackWall",
        location=(0, back_y, WALL_HEIGHT * 0.5),
        scale=(half_w * 2, 0.3, WALL_HEIGHT),
        mat=wall_mat,
    )
    # Front wall
    add_box(
        "FrontWall",
        location=(0, front_y, WALL_HEIGHT * 0.5),
        scale=(half_w * 2, 0.3, WALL_HEIGHT),
        mat=wall_mat,
    )
    # Side walls with panel insets
    for sign in (-1, 1):
        add_box(
            f"SideWall_{sign}",
            location=(sign * half_w, (back_y + front_y) * 0.5, WALL_HEIGHT * 0.5),
            scale=(0.3, back_y - front_y, WALL_HEIGHT),
            mat=wall_mat,
        )
        # Decorative panel inset
        add_box(
            f"SidePanel_{sign}",
            location=(sign * (half_w - 0.16), (back_y + front_y) * 0.5, WALL_HEIGHT * 0.45),
            scale=(0.02, (back_y - front_y) * 0.9, WALL_HEIGHT * 0.7),
            mat=panel_mat,
        )

    # Ceiling
    add_box(
        "Ceiling",
        location=(0, (back_y + front_y) * 0.5, WALL_HEIGHT),
        scale=(half_w * 2, back_y - front_y, 0.15),
        mat=ceiling_mat,
    )

    # Neon wall strips along both side walls (horizontal glow lines)
    for sign in (-1, 1):
        wall_x = sign * (half_w - 0.02)
        for h_frac in [0.3, 0.6, 0.85]:
            mat_choice = neon_cyan if h_frac != 0.6 else neon_purple
            add_box(
                f"WallNeon_{sign}_{int(h_frac*100)}",
                location=(wall_x, (back_y + front_y) * 0.5, WALL_HEIGHT * h_frac),
                scale=(0.02, (back_y - front_y) * 0.95, 0.025),
                mat=mat_choice,
            )

    # Neon strips along the ceiling edges
    for sign in (-1, 1):
        add_box(
            f"CeilingNeon_{sign}",
            location=(sign * (half_w - 0.3), (back_y + front_y) * 0.5, WALL_HEIGHT - 0.08),
            scale=(0.03, (back_y - front_y) * 0.95, 0.03),
            mat=neon_purple,
        )

    # Chrome trim along back wall top
    add_box(
        "BackWallTrim",
        location=(0, back_y - 0.16, WALL_HEIGHT * 0.92),
        scale=(half_w * 1.9, 0.04, 0.06),
        mat=chrome_mat,
    )

    # Join into a single object
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    alley = bpy.context.active_object
    alley.name = "BowlingAlley"

    export_glb(alley, "alley.glb")
    save_blend("alley.blend")


# ---------------------------------------------------------------------------
# 6) Lane Divider Wall — low panel between lanes with neon accent strip
# ---------------------------------------------------------------------------
def build_wall_divider():
    print("[6/6] Building lane divider wall...")
    reset_scene()

    parts = []

    wall_mat = make_material("WallDivider", (0.03, 0.03, 0.10), roughness=0.5, metallic=0.2)
    neon_cyan = make_material("NeonCyan", (0.0, 0.9, 1.0), roughness=0.2, metallic=0.3,
                              emission_color=(0.0, 0.9, 1.0), emission_strength=3.0)

    WALL_W = 0.08
    WALL_H = 0.18
    WALL_L = 21.0  # covers full lane + approach + buffer, centered at origin

    # Base panel
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, WALL_H * 0.5))
    base = bpy.context.active_object
    base.name = "WallDividerBase"
    base.scale = (WALL_W, WALL_L, WALL_H)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = base.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.008
    bevel.segments = 2
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.modifier_apply(modifier="Bevel")
    bpy.ops.object.shade_smooth()
    assign_material(base, wall_mat)
    parts.append(base)

    # Neon accent strip along the top edge
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, WALL_H + 0.006))
    strip = bpy.context.active_object
    strip.name = "WallDividerNeon"
    strip.scale = (WALL_W * 0.6, WALL_L * 0.98, 0.012)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    assign_material(strip, neon_cyan)
    parts.append(strip)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    divider = bpy.context.active_object
    divider.name = "LaneDividerWall"

    export_glb(divider, "wall_divider.glb")
    save_blend("wall_divider.blend")


# ---------------------------------------------------------------------------
# 7) Pin Deck — flat maple-toned surface at the end of each lane
#    Size: LANE_WIDTH × 1.84 m (covers full 4-row triangular pin formation)
#    The deck is centered at the world origin so Three.js can translate it
#    per-lane.  Y=0 keeps it flush with the lane surface.
# ---------------------------------------------------------------------------
def build_pin_deck():
    print("[7/7] Building pin deck...")
    reset_scene()

    LANE_WIDTH = 1.05
    DECK_LENGTH = 1.84   # head-pin to back-pin span + margins
    DECK_THICK = 0.012   # slightly raised from lane — just enough to be visible

    # Bright maple for contrast with dark lane wood
    deck_mat = make_material("PinDeckMaple", (0.82, 0.66, 0.38), roughness=0.20, metallic=0.0)
    # Thin neon foul edge at front of deck (cosmetic)
    edge_mat = make_material("PinDeckEdge", (0.0, 0.9, 1.0), roughness=0.2, metallic=0.3,
                             emission_color=(0.0, 0.9, 1.0), emission_strength=2.5)

    parts = []

    # Main deck surface
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, DECK_THICK / 2))
    deck = bpy.context.active_object
    deck.name = "PinDeckSurface"
    deck.scale = (LANE_WIDTH, DECK_LENGTH, DECK_THICK)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    assign_material(deck, deck_mat)
    parts.append(deck)

    # Neon front edge strip
    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        location=(0, -DECK_LENGTH / 2 + 0.01, DECK_THICK + 0.006)
    )
    edge = bpy.context.active_object
    edge.name = "PinDeckEdge"
    edge.scale = (LANE_WIDTH * 0.95, 0.018, 0.012)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    assign_material(edge, edge_mat)
    parts.append(edge)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    pin_deck = bpy.context.active_object
    pin_deck.name = "PinDeck"

    export_glb(pin_deck, "pin_deck.glb")
    save_blend("pin_deck.blend")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    print("=" * 60)
    print("VR Bowling Alley — Space Theme Asset Generation")
    print("=" * 60)
    build_pin()
    build_ball()
    build_ball_return()
    build_chair()
    build_alley()
    build_wall_divider()
    build_pin_deck()
    print("=" * 60)
    print("Done. All GLB files written to:", MODELS_DIR)
    print("=" * 60)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ERROR: {e}", file=sys.stderr)
        import traceback
        traceback.print_exc()
        sys.exit(1)
