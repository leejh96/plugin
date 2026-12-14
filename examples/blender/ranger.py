"""Design Master original. A polar survey automaton with an insulated sampling pack."""


def build_ranger():
    from pathlib import Path
    from math import cos, sin, tau
    import bpy
    from mathutils import Vector

    output = Path.cwd() / "ranger.blend"
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run in a fresh, empty background Blender process")
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)

    def pigment(name, rgb, glow=0, rough=.52):
        color = [((v / 255 + .055) / 1.055)**2.4 for v in bytes.fromhex(rgb)] + [1]
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = color
        bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Roughness"].default_value = rough
        if glow:
            bsdf.inputs["Emission Color"].default_value = color
            bsdf.inputs["Emission Strength"].default_value = glow
        return mat

    cream = pigment("Porcelain", "FFF7DF")
    enamel = pigment("Coral", "FF6B25")
    gold = pigment("Reflector", "FFBC40")
    midnight = pigment("Rubber", "1A304A")
    slate = pigment("Webbing", "416583")
    cyan = pigment("Ice", "54C7D5")
    face = pigment("Polar glass", "082941", rough=.33)
    led = pigment("Aurora", "81FFFF", 1.8)
    blush = pigment("Cheeks", "FF8271", .72)
    amber = pigment("Radio", "FFDE88", 1.5)
    pieces = {}

    def finish(part, mat, smooth=False):
        obj = bpy.context.object
        obj.data.materials.append(mat)
        if smooth:
            for poly in obj.data.polygons:
                poly.use_smooth = True
        pieces.setdefault((part, mat), []).append(obj)
        return obj

    def oval(part, mat, xyz, radii, tilt=0, detail=16):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=detail, ring_count=detail//2,
                                            location=xyz, rotation=(0, tilt, 0))
        obj = finish(part, mat, True)
        obj.scale = radii
        return obj

    def slab(part, mat, xyz, size, bevel=.025, tilt=0):
        bpy.ops.mesh.primitive_cube_add(location=xyz, size=1, rotation=(0, tilt, 0))
        obj = finish(part, mat)
        for v in obj.data.vertices:
            v.co = [a*b for a,b in zip(v.co,size)]
        mod = obj.modifiers.new("Rounded edge", "BEVEL")
        mod.width = min(bevel,min(size)*.48)
        mod.segments = 3
        bpy.ops.object.modifier_apply(modifier=mod.name)
        return obj

    def shaft(part, mat, a, b, radius, vertices=12):
        a, b = Vector(a), Vector(b)
        bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius,
                                            depth=(b-a).length, location=(a+b)/2)
        obj = finish(part, mat)
        obj.rotation_euler = (b-a).to_track_quat("Z", "Y").to_euler()
        return obj

    # Gasket, display and small projection beacons.
    head = "Helmet"
    oval(head, cream, (0,0,1.82), (.658,.533,.572), detail=40)
    # Shared elliptical profile avoids scalloped seams between nested ellipsoids.
    def shell(mat, rings):
        verts, faces = [], []
        count = 48
        for rx, rz, y in rings:
            start = len(verts)
            for i in range(count):
                a = tau * i / count
                verts.append((rx*cos(a),y,1.8+rz*sin(a)))
                j, k = start+i, start+(i+1)%count
                if start:
                    faces.append((j-count,j,k,k-count))
        if rings[0][0] < .1:
            faces.append(tuple(range(count)))
        mesh = bpy.data.meshes.new(mat.name)
        mesh.from_pydata(verts, [], faces)
        obj = bpy.data.objects.new(mat.name, mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj
        finish(head, mat, True)

    shell(face, [(.592*sin(i*.1), .394*sin(i*.1), -.299-.387*cos(i*.1))
                 for i in range(1, 12)])
    shell(midnight, [(.592*sin(1.1),.394*sin(1.1),-.299-.387*cos(1.1)),
                     (.538,.362,-.487),(.553,.374,-.484),(.563,.381,-.461)])
    shell(enamel, [(.563,.381,-.461),(.572,.393,-.463),(.596,.422,-.426),
                   (.623,.454,-.336),(.638,.474,-.257),(.632,.465,-.169),
                   (.597,.44,-.112)])
    for sign in (-1,1):
        oval(head, led, (.209*sign,-.66,1.82), (.059,.032,.112), detail=24)
        oval(head, blush, (.312*sign,-.595,1.711), (.065,.031,.032))
        shaft(head, midnight, (.55*sign,0,1.81),(.689*sign,0,1.81),.233,20)
        shaft(head, enamel, (.665*sign,0,1.81),(.75*sign,0,1.81),.208,20)
        shaft(head, gold, (.745*sign,0,1.81),(.769*sign,0,1.81),.147,20)
        shaft(head, cream, (.764*sign,0,1.81),(.779*sign,0,1.81),.099,20)
        for i in range(3):
            slab(head, slate, (.78*sign,-.047+.047*i,1.81),(.015,.019,.09),.007)
    smile = [(x,-.665,1.662+4*x*x) for x in (-.071,-.04,0,.04,.071)]
    for a,b in zip(smile, smile[1:]):
        shaft(head, led, a,b,.012,8)
    for end in (smile[0],smile[-1]):
        oval(head, led, end, (.012,.012,.012), detail=10)
    # Hood lamp and receiver.
    slab(head, midnight, (0,-.334,2.255),(.312,.182,.16),.05)
    slab(head, gold, (0,-.422,2.26),(.266,.078,.123),.038)
    slab(head, amber, (0,-.46,2.26),(.18,.03,.073),.02)
    shaft(head, midnight, (-.67,.012,1.94),(-.81,.012,2.36),.025)
    shaft(head, cyan, (-.754,.012,2.193),(-.793,.012,2.31),.032)
    oval(head, amber, (-.81,.012,2.36),(.059,.059,.059))

    # Puffy suit. Cyan neck seal sits under the helmet.
    body = "Suit"
    oval(body, enamel, (0,0,.979),(.411,.31,.461),detail=28)
    oval(body, midnight, (0,0,.696),(.364,.235,.216),detail=24)
    oval(body, cyan, (0,0,1.317),(.483,.416,.155),detail=24)
    oval(body, slate, (0,-.015,1.245),(.444,.369,.109),detail=24)
    oval(body, midnight, (0,0,.777),(.418,.318,.112),detail=24)
    slab(body, slate, (0,-.318,.774),(.215,.067,.115),.022)
    slab(body, gold, (0,-.356,.774),(.13,.021,.069),.009)
    slab(body, cream, (0,-.285,1.022),(.348,.118,.217),.044)
    slab(body, midnight, (0,-.343,1.023),(.286,.055,.155),.025)
    for i,h in enumerate((.044,.065,.095)):
        slab(body, led, (-.087+.044*i,-.375,.982+h/2),(.023,.014,h),.006)
    oval(body, amber, (.085,-.374,1.029),(.029,.014,.029))
    for s in (-1,1):
        slab(body, slate, (.246*s,-.208,1.036),(.082,.087,.37),.017,.14*s)
        slab(body, gold, (.248*s,-.252,1.064),(.093,.045,.075),.009,.14*s)
        slab(body, cream, (.3*s,-.185,.75),(.15,.139,.174),.026)
        slab(body, gold, (.3*s,-.25,.784),(.148,.043,.048),.011)

        leg = "Boot L" if s < 0 else "Boot R"
        x, y = s*.217, .027*s
        oval(leg, slate, (x,y,.494),(.168,.164,.246))
        slab(leg, enamel, (x,y-.125,.491),(.214,.095,.16),.04)
        shaft(leg, gold, (x,y,.355),(x,y,.424),.173)
        slab(leg, cream, (x,y-.05,.231),(.369,.508,.3),.088)
        slab(leg, cyan, (x,y-.21,.169),(.381,.255,.171),.058)
        slab(leg, midnight, (x,y-.058,.084),(.401,.564,.11),.038)
        for i in range(4):
            slab(leg, slate, (x,y-.267+.137*i,.036),(.35,.082,.072),.017)

        arm = "Arm L" if s < 0 else "Arm R"
        oval(arm, enamel, (s*.445,0,.985),(.164,.193,.288),-.38*s,20)
        oval(arm, cream, (s*.42,.005,1.128),(.183,.2,.157),-.38*s,20)
        shaft(arm, gold, (s*.49,-.029,.915),(s*.517,-.032,.833),.167)
        shaft(arm, midnight, (s*.517,-.032,.833),(s*.546,-.04,.743),.169)
        oval(arm, cyan, (s*.566,-.063,.66),(.156,.175,.181),-.19*s,20)
        oval(arm, cyan, (s*.511,-.194,.713),(.072,.087,.104),.24*s)

    pack = "Cryopack"
    slab(pack, midnight, (0,.298,1),(.751,.36,.786),.09)
    slab(pack, cream, (0,.455,1.04),(.588,.253,.633),.076)
    slab(pack, enamel, (0,.574,1.196),(.554,.119,.23),.049)
    slab(pack, gold, (0,.632,1.199),(.328,.033,.044),.016)
    for i in range(4):
        slab(pack, slate, (0,.587,.791+.062*i),(.375,.043,.036),.016)
    for s in (-1,1):
        x = .36*s
        shaft(pack, cyan, (x,.384,.674),(x,.384,1.264),.104)
        for z in (.74,1.147):
            shaft(pack, slate, (x,.384,z),(x,.384,z+.054),.111)
        for z in (.674,1.264):
            oval(pack, enamel, (x,.384,z),(.105,.105,.076))

    # Keep logical groups editable but avoid exporting one mesh per detail.
    for (part, mat), items in pieces.items():
        bpy.ops.object.select_all(action="DESELECT")
        for obj in items:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = items[0]
        if len(items) > 1:
            bpy.ops.object.join()
        obj = bpy.context.object
        bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
        obj.data.name = obj.name = part + " - " + mat.name
    bpy.ops.object.select_all(action="DESELECT")
    if "FINISHED" not in bpy.ops.wm.save_as_mainfile(filepath=str(output),compress=True):
        raise RuntimeError("Could not save the polar ranger")
    return {"file": output.name, "meshes": len(pieces), "front": "-Y", "pose": "static"}


result = build_ranger()
