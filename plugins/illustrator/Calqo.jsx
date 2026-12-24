/**
 * Calqo companion for Illustrator, a prototype.
 *
 * Saves artboards as a package that Calqo opens as layers, and rebuilds a
 * package from Calqo as objects to edit. It works on files the user picks, has
 * no network access and never saves the Illustrator document: that stays with
 * File > Save As.
 *
 * Illustrator runs ECMAScript 3, so there is no JSON, no typed array and no
 * array method younger than 1999. A point is a pixel in Calqo.
 */
(function () {
  var FORMAT = 'calqo-figma';
  var TAG = 'calqo';
  var STATE = 'calqo-state';
  /** Letters sit this far below the middle of their line, as a share of the
   * size. Illustrator tells scripts nothing about a font's height. */
  var DROP = 0.35;
  var FRENCH = String(app.locale).slice(0, 2) === 'fr';
  function say(en, fr) {
    return FRENCH ? fr : en;
  }

  // --- Small helpers ---------------------------------------------------------

  function each(items, visit) {
    for (var i = 0; i < items.length; i++) visit(items[i], i);
  }
  function has(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }
  function round(value) {
    var near = Math.round(value * 10000) / 10000;
    return near === 0 ? 0 : near;
  }
  /** First `b`, then `a`. Matrices are [a, b, c, d, e, f], as in SVG. */
  function multiply(a, b) {
    return [
      a[0] * b[0] + a[2] * b[1],
      a[1] * b[0] + a[3] * b[1],
      a[0] * b[2] + a[2] * b[3],
      a[1] * b[2] + a[3] * b[3],
      a[0] * b[4] + a[2] * b[5] + a[4],
      a[1] * b[4] + a[3] * b[5] + a[5]
    ];
  }
  function invert(m) {
    var det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-12) return null;
    return [
      m[3] / det,
      -m[1] / det,
      -m[2] / det,
      m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det,
      (m[1] * m[4] - m[0] * m[5]) / det
    ];
  }
  function apply(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }
  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }
  function Problem(message) {
    this.message = message;
  }
  function damaged() {
    return new Problem(
      say(
        'This file is damaged or was not saved by Calqo.',
        'Ce fichier est endommagé ou ne vient pas de Calqo.'
      )
    );
  }

  // --- JSON ------------------------------------------------------------------

  var ESCAPES = {
    '"': '"',
    '\\': '\\',
    '/': '/',
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t'
  };

  function hex4(code) {
    var text = code.toString(16);
    while (text.length < 4) text = '0' + text;
    return text;
  }
  function quote(text) {
    var out = '"';
    for (var i = 0; i < text.length; i++) {
      var letter = text.charAt(i);
      var code = text.charCodeAt(i);
      if (letter === '"' || letter === '\\') out += '\\' + letter;
      else if (code < 32 || code > 126) out += '\\u' + hex4(code);
      else out += letter;
    }
    return out + '"';
  }
  function toJson(value) {
    if (value === null) return 'null';
    if (typeof value === 'string') return quote(value);
    if (typeof value === 'number') return isFinite(value) ? String(value) : '0';
    if (typeof value === 'boolean') return String(value);
    var parts = [];
    if (value instanceof Array) {
      each(value, function (entry) {
        parts.push(toJson(entry));
      });
      return '[' + parts.join(',') + ']';
    }
    for (var key in value)
      if (has(value, key) && value[key] !== undefined)
        parts.push(quote(key) + ':' + toJson(value[key]));
    return '{' + parts.join(',') + '}';
  }

  /** Reads JSON without running it, because the file may come from anyone. */
  function fromJson(text) {
    var at = 0;
    function skip() {
      while (at < text.length && text.charCodeAt(at) <= 32) at++;
    }
    function word(name, value) {
      if (text.substr(at, name.length) !== name) throw damaged();
      at += name.length;
      return value;
    }
    function string() {
      var out = '';
      at++;
      for (;;) {
        var end = text.indexOf('"', at);
        if (end < 0) throw damaged();
        var slash = text.substring(at, end).indexOf('\\');
        if (slash < 0) {
          out += text.substring(at, end);
          at = end + 1;
          return out;
        }
        out += text.substr(at, slash);
        at += slash + 1;
        var letter = text.charAt(at++);
        if (letter === 'u') {
          var code = text.substr(at, 4);
          if (!/^[0-9a-fA-F]{4}$/.test(code)) throw damaged();
          out += String.fromCharCode(parseInt(code, 16));
          at += 4;
        } else {
          if (!has(ESCAPES, letter)) throw damaged();
          out += ESCAPES[letter];
        }
      }
    }
    function value(depth) {
      if (depth > 200) throw damaged();
      skip();
      var letter = text.charAt(at);
      var out;
      if (letter === '"') return string();
      if (letter === 't') return word('true', true);
      if (letter === 'f') return word('false', false);
      if (letter === 'n') return word('null', null);
      if (letter === '[' || letter === '{') {
        var isList = letter === '[';
        var close = isList ? ']' : '}';
        out = isList ? [] : {};
        at++;
        skip();
        if (text.charAt(at) === close) {
          at++;
          return out;
        }
        for (;;) {
          skip();
          if (isList) out.push(value(depth + 1));
          else {
            if (text.charAt(at) !== '"') throw damaged();
            var key = string();
            skip();
            if (text.charAt(at++) !== ':') throw damaged();
            out[key] = value(depth + 1);
          }
          skip();
          var next = text.charAt(at++);
          if (next === close) return out;
          if (next !== ',') throw damaged();
        }
      }
      var start = at;
      while (
        at < text.length &&
        '+-.0123456789eE'.indexOf(text.charAt(at)) >= 0
      )
        at++;
      out = Number(text.substring(start, at));
      if (start === at || isNaN(out)) throw damaged();
      return out;
    }
    var result = value(0);
    skip();
    if (at !== text.length) throw damaged();
    return result;
  }

  // --- Bytes, as strings with a letter for each ------------------------------

  function fromUtf8(bytes) {
    try {
      return decodeURIComponent(
        bytes.replace(/[%\x80-\xff]/g, function (letter) {
          var code = letter.charCodeAt(0).toString(16);
          return '%' + (code.length < 2 ? '0' : '') + code;
        })
      );
    } catch (error) {
      throw damaged();
    }
  }
  function number32(bytes, at) {
    return (
      bytes.charCodeAt(at) +
      bytes.charCodeAt(at + 1) * 256 +
      bytes.charCodeAt(at + 2) * 65536 +
      bytes.charCodeAt(at + 3) * 16777216
    );
  }
  function bytes32(value) {
    return String.fromCharCode(
      value & 255,
      (value >>> 8) & 255,
      (value >>> 16) & 255,
      (value >>> 24) & 255
    );
  }
  function bytes16(value) {
    return String.fromCharCode(value & 255, (value >>> 8) & 255);
  }

  var crcTable = null;
  function crc32(bytes) {
    var i;
    if (!crcTable) {
      crcTable = [];
      for (i = 0; i < 256; i++) {
        var c = i;
        for (var k = 0; k < 8; k++)
          c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[i] = c;
      }
    }
    var crc = -1;
    for (i = 0; i < bytes.length; i++)
      crc = crcTable[(crc ^ bytes.charCodeAt(i)) & 255] ^ (crc >>> 8);
    return (crc ^ -1) >>> 0;
  }

  var roundKeys = null;
  function sha256(bytes) {
    var i;
    var j;
    if (!roundKeys) {
      roundKeys = [];
      for (var prime = 2; roundKeys.length < 64; prime++) {
        for (j = 2; j * j <= prime && prime % j; j++);
        if (j * j > prime) {
          var root = Math.pow(prime, 1 / 3);
          roundKeys.push(((root - Math.floor(root)) * 4294967296) | 0);
        }
      }
    }
    var h = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
      0x1f83d9ab, 0x5be0cd19
    ];
    var size = bytes.length;
    var tail = bytes.substring(size - (size % 64)) + '\x80';
    while (tail.length % 64 !== 56) tail += '\x00';
    var high = Math.floor(size / 536870912);
    var low = (size * 8) >>> 0;
    each([high, low], function (part) {
      tail += String.fromCharCode(
        (part >>> 24) & 255,
        (part >>> 16) & 255,
        (part >>> 8) & 255,
        part & 255
      );
    });
    var w = [];
    function block(data, at) {
      for (i = 0; i < 16; i++, at += 4)
        w[i] =
          (data.charCodeAt(at) << 24) |
          (data.charCodeAt(at + 1) << 16) |
          (data.charCodeAt(at + 2) << 8) |
          data.charCodeAt(at + 3);
      for (i = 16; i < 64; i++) {
        var p = w[i - 15];
        var q = w[i - 2];
        w[i] =
          (w[i - 16] +
            (((p >>> 7) | (p << 25)) ^ ((p >>> 18) | (p << 14)) ^ (p >>> 3)) +
            w[i - 7] +
            (((q >>> 17) | (q << 15)) ^
              ((q >>> 19) | (q << 13)) ^
              (q >>> 10))) |
          0;
      }
      var s = h.slice(0);
      for (i = 0; i < 64; i++) {
        var a = s[0];
        var e = s[4];
        var one =
          (s[7] +
            (((e >>> 6) | (e << 26)) ^
              ((e >>> 11) | (e << 21)) ^
              ((e >>> 25) | (e << 7))) +
            ((e & s[5]) ^ (~e & s[6])) +
            roundKeys[i] +
            w[i]) |
          0;
        var two =
          ((((a >>> 2) | (a << 30)) ^
            ((a >>> 13) | (a << 19)) ^
            ((a >>> 22) | (a << 10))) +
            ((a & s[1]) ^ (a & s[2]) ^ (s[1] & s[2]))) |
          0;
        s = [(one + two) | 0, a, s[1], s[2], (s[3] + one) | 0, e, s[5], s[6]];
      }
      for (i = 0; i < 8; i++) h[i] = (h[i] + s[i]) | 0;
    }
    for (var at = 0; at + 64 <= size; at += 64) block(bytes, at);
    for (at = 0; at < tail.length; at += 64) block(tail, at);
    var out = '';
    each(h, function (part) {
      out += hex4(part >>> 16) + hex4(part & 65535);
    });
    return out;
  }

  /** The files in a ZIP archive without compression, as Calqo writes it. */
  function unzip(bytes) {
    var files = {};
    var at = 0;
    while (number32(bytes, at) === 0x04034b50) {
      var method = bytes.charCodeAt(at + 8) + bytes.charCodeAt(at + 9);
      var flags = bytes.charCodeAt(at + 6);
      var size = number32(bytes, at + 18);
      var nameSize = number32(bytes, at + 26) % 65536;
      var extra = bytes.charCodeAt(at + 28) + bytes.charCodeAt(at + 29) * 256;
      var name = bytes.substr(at + 30, nameSize);
      var start = at + 30 + nameSize + extra;
      if (method || flags & 9 || start + size > bytes.length) throw damaged();
      if (
        !/^(manifest\.json|images\/[0-9a-f]{64}|render\/\d+\.png)$/.test(name)
      )
        throw damaged();
      files[name] = bytes.substr(start, size);
      if (crc32(files[name]) !== number32(bytes, at + 14)) throw damaged();
      at = start + size;
    }
    if (!files['manifest.json']) throw damaged();
    return files;
  }
  function zip(files) {
    var body = '';
    var directory = '';
    each(files, function (file) {
      var data = file[1];
      var name = file[0];
      var about =
        bytes16(0) +
        bytes16(0) +
        bytes16(0x21) +
        bytes32(crc32(data)) +
        bytes32(data.length) +
        bytes32(data.length) +
        bytes16(name.length) +
        bytes16(0);
      var at = body.length;
      body += 'PK\x03\x04' + bytes16(20) + bytes16(0) + about + name + data;
      directory +=
        'PK\x01\x02' +
        bytes16(20) +
        bytes16(20) +
        bytes16(0) +
        about +
        bytes16(0) +
        bytes16(0) +
        bytes16(0) +
        bytes32(0) +
        bytes32(at) +
        name;
    });
    return (
      body +
      directory +
      'PK\x05\x06' +
      bytes16(0) +
      bytes16(0) +
      bytes16(files.length) +
      bytes16(files.length) +
      bytes32(directory.length) +
      bytes32(body.length) +
      bytes16(0)
    );
  }

  function readFile(file) {
    file.encoding = 'BINARY';
    if (!file.open('r'))
      throw new Problem(
        say('The file could not be read.', 'Le fichier n’a pas pu être lu.')
      );
    var bytes = file.read();
    file.close();
    return bytes;
  }
  function writeFile(file, bytes) {
    file.encoding = 'BINARY';
    var done = file.open('w') && file.write(bytes);
    done = file.close() && done;
    if (!done)
      throw new Problem(
        say(
          'The file could not be saved.',
          'Le fichier n’a pas pu être enregistré.'
        )
      );
  }
  var temporary = 0;
  function tempFile(suffix) {
    temporary++;
    return new File(
      Folder.temp + '/calqo-' + new Date().getTime() + '-' + temporary + suffix
    );
  }

  // --- Outlines --------------------------------------------------------------

  /** A contour is { closed, points }, a point [x, y, inX, inY, outX, outY] with
   * handles as places, not as distances. */
  function corner(x, y) {
    return [x, y, x, y, x, y];
  }
  function parsePath(data) {
    var words = data.match(/[A-Za-z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g) || [];
    var out = [];
    var contour = null;
    var at = 0;
    var kind = '';
    function next() {
      var value = Number(words[at++]);
      if (isNaN(value)) throw damaged();
      return value;
    }
    while (at < words.length) {
      if (/[A-Za-z]/.test(words[at])) kind = words[at++];
      if (kind === 'M') {
        contour = { closed: false, points: [corner(next(), next())] };
        out.push(contour);
        kind = 'L';
      } else if (!contour) throw damaged();
      else if (kind === 'L') contour.points.push(corner(next(), next()));
      else if (kind === 'C') {
        var last = contour.points[contour.points.length - 1];
        last[4] = next();
        last[5] = next();
        var inX = next();
        var inY = next();
        var x = next();
        var y = next();
        contour.points.push([x, y, inX, inY, x, y]);
      } else if (kind === 'Z') {
        var first = contour.points[0];
        var end = contour.points[contour.points.length - 1];
        contour.closed = true;
        if (
          contour.points.length > 1 &&
          Math.abs(first[0] - end[0]) < 1e-3 &&
          Math.abs(first[1] - end[1]) < 1e-3
        ) {
          first[2] = end[2];
          first[3] = end[3];
          contour.points.pop();
        }
        kind = '';
      } else throw damaged();
    }
    return out;
  }
  function box(w, h, radii) {
    var limit = Math.min(w, h) / 2;
    var r = [0, 0, 0, 0];
    if (radii)
      each(radii, function (value, i) {
        r[i] = Math.min(value, limit);
      });
    var k = 0.5522847498;
    var points = [];
    // For each corner: its place, and the way in and out along the edges.
    each(
      [
        [0, 0, 0, 1, 1, 0],
        [w, 0, -1, 0, 0, 1],
        [w, h, 0, -1, -1, 0],
        [0, h, 1, 0, 0, -1]
      ],
      function (c, i) {
        var s = r[i];
        if (!s) return points.push(corner(c[0], c[1]));
        var a = [c[0] + c[2] * s, c[1] + c[3] * s];
        var b = [c[0] + c[4] * s, c[1] + c[5] * s];
        var pull = s * k;
        points.push(
          [a[0], a[1], a[0], a[1], a[0] - c[2] * pull, a[1] - c[3] * pull],
          [b[0], b[1], b[0] - c[4] * pull, b[1] - c[5] * pull, b[0], b[1]]
        );
      }
    );
    return [{ closed: true, points: points }];
  }
  function oval(w, h) {
    var k = 0.5522847498 / 2;
    var points = [];
    each(
      [
        [0, -1, 1, 0],
        [1, 0, 0, 1],
        [0, 1, -1, 0],
        [-1, 0, 0, -1]
      ],
      function (p) {
        var x = 0.5 + p[0] / 2;
        var y = 0.5 + p[1] / 2;
        points.push([
          x * w,
          y * h,
          (x - p[2] * k) * w,
          (y - p[3] * k) * h,
          (x + p[2] * k) * w,
          (y + p[3] * k) * h
        ]);
      }
    );
    return [{ closed: true, points: points }];
  }

  // --- Calqo to Illustrator --------------------------------------------------

  var BLENDS = [
    ['multiply', 'MULTIPLY'],
    ['screen', 'SCREEN'],
    ['overlay', 'OVERLAY'],
    ['soft-light', 'SOFTLIGHT'],
    ['hard-light', 'HARDLIGHT'],
    ['color-dodge', 'COLORDODGE'],
    ['color-burn', 'COLORBURN'],
    ['darken', 'DARKEN'],
    ['lighten', 'LIGHTEN'],
    ['difference', 'DIFFERENCE'],
    ['exclusion', 'EXCLUSION'],
    ['hue', 'HUE'],
    ['saturation', 'SATURATIONBLEND'],
    ['color', 'COLORBLEND'],
    ['luminosity', 'LUMINOSITY']
  ];
  var WEIGHTS = [
    [/thin|hairline/i, 100],
    [/(extra|ultra)[ -]?light/i, 200],
    [/(semi|demi)[ -]?bold/i, 600],
    [/(extra|ultra)[ -]?bold/i, 800],
    [/light/i, 300],
    [/medium/i, 500],
    [/black|heavy/i, 900],
    [/bold/i, 700]
  ];
  function weightOf(style) {
    for (var i = 0; i < WEIGHTS.length; i++)
      if (WEIGHTS[i][0].test(style)) return WEIGHTS[i][1];
    return 400;
  }
  function isSlanted(style) {
    return /italic|oblique/i.test(style);
  }
  var fonts = null;
  function findFont(family, weight, italic) {
    var key;
    if (!fonts) {
      fonts = {};
      each(app.textFonts, function (font) {
        key = ' ' + font.family.toLowerCase();
        (fonts[key] = fonts[key] || []).push(font);
      });
    }
    var best = null;
    var least = Infinity;
    each(fonts[' ' + family.toLowerCase()] || [], function (font) {
      var away =
        Math.abs(weightOf(font.style) - weight) +
        (isSlanted(font.style) === !!italic ? 0 : 1000);
      if (away < least) {
        best = font;
        least = away;
      }
    });
    return best;
  }
  function rgb(color) {
    var out = new RGBColor();
    out.red = parseInt(color.substr(1, 2), 16);
    out.green = parseInt(color.substr(3, 2), 16);
    out.blue = parseInt(color.substr(5, 2), 16);
    return out;
  }
  function toMatrix(m) {
    var out = app.getIdentityMatrix();
    out.mValueA = m[0];
    out.mValueB = m[1];
    out.mValueC = m[2];
    out.mValueD = m[3];
    out.mValueTX = m[4];
    out.mValueTY = m[5];
    return out;
  }
  /** A gradient's own square, seen in the document: where it starts, along it
   * and across it. */
  function axes(color) {
    var angle = (color.angle * Math.PI) / 180;
    var x = Math.cos(angle) * color.length;
    var y = Math.sin(angle) * color.length;
    var m = color.matrix;
    var out = [x, y, -y, x, color.origin[0], color.origin[1]];
    return m
      ? multiply(
          [m.mValueA, m.mValueB, m.mValueC, m.mValueD, m.mValueTX, m.mValueTY],
          out
        )
      : out;
  }

  function Builder(doc, manifest, files, left, top) {
    this.doc = doc;
    this.manifest = manifest;
    this.files = files;
    /** From an artboard in Calqo to the document, where up is positive. */
    this.base = [1, 0, 0, -1, left, top];
    this.notes = [];
    /** Hidden and locked items cannot be changed any more, so that comes last. */
    this.last = [];
  }
  Builder.prototype.note = function (message, node) {
    var text = node.name + ': ' + message;
    for (var i = 0; i < this.notes.length; i++)
      if (this.notes[i] === text) return;
    this.notes.push(text);
  };
  /** Apply a Calqo matrix to an item that stands where it would without it. */
  Builder.prototype.turn = function (item, m) {
    var change = multiply(multiply(this.base, m), invert(this.base));
    item.transform(
      toMatrix(change),
      true,
      true,
      true,
      true,
      Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * 100,
      Transformation.DOCUMENTORIGIN
    );
  };
  Builder.prototype.path = function (parent, contours, evenodd, m) {
    var full = multiply(this.base, m);
    function trace(path, contour) {
      each(contour.points, function (p) {
        var point = path.pathPoints.add();
        point.anchor = apply(full, p[0], p[1]);
        point.leftDirection = apply(full, p[2], p[3]);
        point.rightDirection = apply(full, p[4], p[5]);
        point.pointType = PointType.CORNER;
      });
      path.closed = contour.closed;
      path.filled = false;
      path.stroked = false;
      path.evenodd = evenodd;
    }
    if (contours.length === 1) {
      var single = parent.pathItems.add();
      trace(single, contours[0]);
      return { item: single, style: single };
    }
    var compound = parent.compoundPathItems.add();
    each(contours, function (contour) {
      trace(compound.pathItems.add(), contour);
    });
    // The first path carries the look of all of them.
    return { item: compound, style: compound.pathItems[0] };
  };
  Builder.prototype.outline = function (node) {
    var geometry = node.geometry;
    if (geometry.kind === 'rect')
      return { evenodd: false, contours: box(node.w, node.h, geometry.radii) };
    if (geometry.kind === 'ellipse')
      return { evenodd: false, contours: oval(node.w, node.h) };
    var contours = [];
    each(geometry.paths, function (path) {
      contours = contours.concat(parsePath(path.data));
    });
    return {
      evenodd:
        geometry.paths.length > 0 && geometry.paths[0].rule === 'evenodd',
      contours: contours
    };
  };
  Builder.prototype.gradient = function (shape, paint, node, m) {
    var gradient = this.doc.gradients.add();
    var radial = paint.shape !== 'linear';
    gradient.type = radial ? GradientType.RADIAL : GradientType.LINEAR;
    if (radial && paint.shape !== 'radial')
      this.note(
        say('gradient is now radial', 'le dégradé est maintenant radial'),
        node
      );
    while (gradient.gradientStops.length < paint.stops.length)
      gradient.gradientStops.add();
    each(paint.stops, function (from, i) {
      var stop = gradient.gradientStops[i];
      stop.rampPoint = from.offset * 100;
      stop.midPoint = 50;
      stop.color = rgb(from.color);
      stop.opacity = from.opacity * 100;
    });
    // One stop is a plain color.
    if (paint.stops.length === 1) {
      gradient.gradientStops[1].rampPoint = 100;
      gradient.gradientStops[1].color = rgb(paint.stops[0].color);
      gradient.gradientStops[1].opacity = paint.stops[0].opacity * 100;
    }
    var color = new GradientColor();
    color.gradient = gradient;
    shape.style.filled = true;
    shape.style.fillColor = color;
    // Illustrator lays the gradient out by itself, so move it from there.
    var back = invert(paint.transform);
    if (!back) return;
    var full = multiply(
      multiply(this.base, m),
      multiply([node.w, 0, 0, node.h, 0, 0], back)
    );
    var start = apply(full, radial ? 0.5 : 0, 0.5);
    var end = apply(full, 1, 0.5);
    var side = apply(full, radial ? 0.5 : 0, radial ? 0 : -0.5);
    var wanted = [
      end[0] - start[0],
      end[1] - start[1],
      side[0] - start[0],
      side[1] - start[1],
      start[0],
      start[1]
    ];
    var now = invert(axes(shape.style.fillColor));
    if (now)
      shape.item.transform(
        toMatrix(multiply(wanted, now)),
        false,
        false,
        true,
        false,
        100,
        Transformation.DOCUMENTORIGIN
      );
  };
  Builder.prototype.picture = function (parent, image, x, y, w, h, m, node) {
    var about = this.manifest.images[image];
    var bytes = this.files['images/' + image];
    var suffix =
      about && { 'image/png': '.png', 'image/jpeg': '.jpg' }[about.type];
    if (!bytes || !suffix) {
      this.note(
        say('picture could not be read', 'l’image n’a pas pu être lue'),
        node
      );
      return false;
    }
    var file = tempFile(suffix);
    writeFile(file, bytes);
    try {
      var item = parent.placedItems.add();
      item.file = file;
      item.position = apply(this.base, x, y);
      item.width = w;
      item.height = h;
      this.turn(item, m);
      // The picture becomes part of the document. From here `item` is gone.
      item.embed();
    } finally {
      file.remove();
    }
    return true;
  };
  Builder.prototype.imageFill = function (parent, paint, node, m) {
    var size = this.manifest.images[paint.image] || { width: 1, height: 1 };
    var w = node.w;
    var h = node.h;
    var x = 0;
    var y = 0;
    var t = paint.transform;
    if (paint.fit === 'crop' && t && t[0] && t[3]) {
      w = node.w / t[0];
      h = node.h / t[3];
      x = -t[4] * w;
      y = -t[5] * h;
    } else if (paint.fit !== 'crop') {
      if (paint.fit === 'tile')
        this.note(
          say(
            'pattern is now one picture',
            'le motif est maintenant une image'
          ),
          node
        );
      var scale = Math[paint.fit === 'fit' ? 'min' : 'max'](
        node.w / size.width,
        node.h / size.height
      );
      w = size.width * scale;
      h = size.height * scale;
      x = (node.w - w) / 2;
      y = (node.h - h) / 2;
    }
    var holder = parent.groupItems.add();
    holder.name = node.name;
    if (!this.picture(holder, paint.image, x, y, w, h, m, node)) {
      holder.remove();
      return null;
    }
    var plain = node.geometry.kind === 'rect' && !node.geometry.radii;
    var over = 0.01;
    if (
      !plain ||
      x < -over ||
      y < -over ||
      x + w > node.w + over ||
      y + h > node.h + over
    )
      this.clip(holder, this.outline(node), m);
    holder.opacity = paint.opacity * 100;
    return holder;
  };
  /** The topmost path of a clipped group cuts what is below it. */
  Builder.prototype.clip = function (group, outline, m) {
    var cut = this.path(group, outline.contours, outline.evenodd, m);
    cut.style.clipping = true;
    group.clipped = true;
  };
  Builder.prototype.stroke = function (shape, stroke, node, m) {
    var paint = stroke.paints[stroke.paints.length - 1];
    var style = shape.style;
    style.stroked = true;
    style.strokeWidth =
      stroke.weight * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    if (paint.type === 'solid') style.strokeColor = rgb(paint.color);
    else {
      style.strokeColor = rgb(
        paint.type === 'gradient' ? paint.stops[0].color : '#000000'
      );
      this.note(
        say('outline has one color now', 'le contour a maintenant une couleur'),
        node
      );
    }
    style.strokeDashes = stroke.dash || [];
    style.strokeCap = {
      butt: StrokeCap.BUTTENDCAP,
      round: StrokeCap.ROUNDENDCAP,
      square: StrokeCap.PROJECTINGENDCAP
    }[stroke.cap || 'butt'];
    style.strokeJoin = {
      miter: StrokeJoin.MITERENDJOIN,
      round: StrokeJoin.ROUNDENDJOIN,
      bevel: StrokeJoin.BEVELENDJOIN
    }[stroke.join || 'miter'];
    if (stroke.align !== 'center')
      this.note(
        say(
          'outline is now centered on the edge',
          'le contour est maintenant centré sur le bord'
        ),
        node
      );
  };
  Builder.prototype.shape = function (parent, node, m) {
    var self = this;
    var outline = this.outline(node);
    if (!outline.contours.length) return null;
    var fills = node.fills;
    var strokes = node.stroke ? node.stroke.paints : [];
    if (!fills.length && !strokes.length) return null;
    var alpha = (fills[0] || strokes[strokes.length - 1]).opacity;
    // One object can hold one fill and one outline of the same opacity.
    if (
      fills.length < 2 &&
      !(fills[0] && fills[0].type === 'image') &&
      (!fills.length ||
        !strokes.length ||
        strokes[strokes.length - 1].opacity === alpha)
    ) {
      var shape = this.path(parent, outline.contours, outline.evenodd, m);
      if (fills[0]) this.fill(shape, fills[0], node, m);
      if (strokes.length) this.stroke(shape, node.stroke, node, m);
      return { item: shape.item, alpha: alpha };
    }
    if (fills.length === 1 && !strokes.length) {
      var photo = this.imageFill(parent, fills[0], node, m);
      return photo && { item: photo, alpha: alpha };
    }
    var group = parent.groupItems.add();
    each(fills, function (paint) {
      if (paint.type === 'image') return self.imageFill(group, paint, node, m);
      var layer = self.path(group, outline.contours, outline.evenodd, m);
      self.fill(layer, paint, node, m);
      layer.item.opacity = paint.opacity * 100;
    });
    if (strokes.length) {
      var line = this.path(group, outline.contours, outline.evenodd, m);
      this.stroke(line, node.stroke, node, m);
      line.item.opacity = strokes[strokes.length - 1].opacity * 100;
    }
    return { item: group, alpha: 1 };
  };
  Builder.prototype.fill = function (shape, paint, node, m) {
    if (paint.type === 'gradient') return this.gradient(shape, paint, node, m);
    shape.style.filled = true;
    shape.style.fillColor = rgb(paint.color);
  };

  Builder.prototype.text = function (parent, node, m) {
    var self = this;
    var segments = node.segments;
    var first = segments[0];
    if (!first) return null;
    var lead = first.leading || first.size * 1.2;
    var align = { center: 0.5, right: 1 }[node.align] || 0;
    var frame;
    if (node.resize === 'both')
      frame = parent.textFrames.pointText(
        apply(this.base, node.w * align, lead / 2 + first.size * DROP)
      );
    else {
      // The first line starts one line height below the top of the area.
      var up = lead / 2 - first.size * DROP;
      var corners = apply(this.base, 0, -up);
      frame = parent.textFrames.areaText(
        parent.pathItems.rectangle(corners[1], corners[0], node.w, node.h + up)
      );
      frame.firstBaseline = FirstBaselineType.BASELINELEADING;
    }
    var words = '';
    var runs = [];
    each(segments, function (segment) {
      var text = segment.text.replace(/\r\n?|\n|\u2028|\u2029/g, '\r');
      if (segment['case'] === 'lower') text = text.toLowerCase();
      runs.push([words.length, text.length]);
      words += text;
    });
    frame.contents = words;
    function style(attributes, segment) {
      var font = findFont(segment.family, segment.weight, segment.italic);
      if (font) attributes.textFont = font;
      else
        self.note(
          say('font missing: ', 'police absente : ') + segment.family,
          node
        );
      attributes.size = segment.size;
      attributes.autoLeading = false;
      attributes.leading = segment.leading || segment.size * 1.2;
      attributes.tracking = ((segment.spacing || 0) / segment.size) * 1000;
      var paint = segment.fills[segment.fills.length - 1];
      if (paint && paint.type === 'solid')
        attributes.fillColor = rgb(paint.color);
      else if (paint) {
        if (paint.type === 'gradient')
          attributes.fillColor = rgb(paint.stops[0].color);
        self.note(
          say('text has one color now', 'le texte a maintenant une couleur'),
          node
        );
      }
      attributes.underline = segment.decoration === 'underline';
      attributes.strikeThrough = segment.decoration === 'strikethrough';
      attributes.capitalization =
        {
          upper: FontCapsOption.ALLCAPS,
          'small-caps': FontCapsOption.SMALLCAPS
        }[segment['case']] || FontCapsOption.NORMALCAPS;
    }
    style(frame.textRange.characterAttributes, first);
    each(segments, function (segment, i) {
      if (!i) return;
      for (var at = runs[i][0]; at < runs[i][0] + runs[i][1]; at++)
        style(frame.characters[at].characterAttributes, segment);
    });
    var lines = frame.textRange.paragraphAttributes;
    lines.justification = {
      left: Justification.LEFT,
      center: Justification.CENTER,
      right: Justification.RIGHT,
      justify: Justification.FULLJUSTIFYLASTLINELEFT
    }[node.align];
    lines.hyphenation = false;
    if (node.paragraph) lines.spaceAfter = node.paragraph;
    if (node.valign && node.resize !== 'both')
      this.note(
        say(
          'text starts at the top now',
          'le texte commence maintenant en haut'
        ),
        node
      );
    var stroke = node.stroke && node.stroke.paints[0];
    if (stroke && stroke.type === 'solid') {
      frame.textRange.characterAttributes.strokeColor = rgb(stroke.color);
      frame.textRange.characterAttributes.strokeWeight = node.stroke.weight;
    }
    this.turn(frame, m);
    var fill = first.fills[first.fills.length - 1];
    return { item: frame, alpha: fill ? fill.opacity : 1 };
  };

  /** `own` is set for a group that holds nothing else, which a mask can cut. */
  Builder.prototype.children = function (parent, nodes, m, own) {
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!node.mask) {
        this.draw(parent, node, m);
        continue;
      }
      // It cuts every later sibling.
      var group = own && !i ? parent : parent.groupItems.add();
      if (group !== parent) group.name = node.name;
      this.children(group, nodes.slice(i + 1), m);
      if (node.type === 'shape')
        this.clip(group, this.outline(node), multiply(m, node.matrix));
      if (node.type !== 'shape')
        this.note(say('mask was left out', 'le masque a été ignoré'), node);
      else if (node.mask !== 'vector' && !isOpaque(node))
        this.note(
          say(
            'mask cuts with its outline now',
            'le masque découpe maintenant avec son contour'
          ),
          node
        );
      return;
    }
  };
  /** Whether the outline of a shape cuts just like the shape itself. */
  function isOpaque(node) {
    var fill = node.fills[0];
    return (
      !!fill &&
      fill.type === 'solid' &&
      fill.opacity === 1 &&
      !node.stroke &&
      !(node.opacity < 1) &&
      !(node.effects && node.effects.length)
    );
  }
  Builder.prototype.group = function (parent, node, m) {
    var group = parent.groupItems.add();
    if (node.type === 'frame') {
      var paper = {
        name: node.name,
        w: node.w,
        h: node.h,
        geometry: { kind: 'rect', radii: node.radii },
        fills: node.fills,
        stroke: node.stroke
      };
      var made = this.shape(group, paper, m);
      if (made) {
        made.item.name = say('Background', 'Fond');
        made.item.opacity = made.alpha * 100;
      }
    }
    this.children(group, node.children, m, node.type === 'group');
    if (node.clip)
      this.clip(
        group,
        { evenodd: false, contours: box(node.w, node.h, node.radii) },
        m
      );
    return { item: group, alpha: 1 };
  };
  Builder.prototype.draw = function (parent, node, above) {
    var m = multiply(above, node.matrix);
    var made;
    if (node.type === 'text') made = this.text(parent, node, m);
    else if (node.type === 'shape') made = this.shape(parent, node, m);
    else if (node.type === 'picture') {
      var holder = parent.groupItems.add();
      if (this.picture(holder, node.image, 0, 0, node.w, node.h, m, node))
        made = { item: holder, alpha: 1 };
      else holder.remove();
    } else made = this.group(parent, node, m);
    if (!made) return null;
    var item = made.item;
    item.name = node.name;
    item.opacity =
      (node.opacity === undefined ? 1 : node.opacity) * made.alpha * 100;
    each(BLENDS, function (blend) {
      if (blend[0] === node.blend) item.blendingMode = BlendModes[blend[1]];
    });
    if (node.effects && node.effects.length)
      this.note(
        say('shadow or blur was left out', 'l’ombre ou le flou a été ignoré'),
        node
      );
    if (node.hidden || node.locked) this.last.push([item, node]);
    return item;
  };

  function getTag(item, name) {
    for (var i = 0; i < item.tags.length; i++)
      if (item.tags[i].name === name) return item.tags[i].value;
    return '';
  }
  function setTag(item, name, value) {
    var tag = item.tags.add();
    tag.name = name;
    tag.value = value;
  }
  /** What an artboard from Calqo looked like, to notice later changes. Moving
   * the whole of it does not count. */
  function stateOf(group) {
    var left = group.geometricBounds[0];
    var top = group.geometricBounds[1];
    var parts = [];
    function visit(item) {
      var b = item.geometricBounds;
      parts.push(
        item.typename,
        Math.round(b[0] - left),
        Math.round(top - b[1]),
        Math.round(b[2] - left),
        Math.round(top - b[3]),
        Math.round(item.opacity)
      );
      if (item.typename === 'TextFrame') parts.push(quote(item.contents));
      if (item.typename === 'PathItem' && item.filled) {
        var c = item.fillColor;
        parts.push(c.typename, c.red, c.green, c.blue);
      }
      if (item.typename === 'GroupItem') each(item.pageItems, visit);
    }
    visit(group);
    return parts.length + '-' + crc32(parts.join('|')).toString(16);
  }
  function tagged(doc, key) {
    for (var i = 0; i < doc.groupItems.length; i++)
      if (getTag(doc.groupItems[i], TAG) === key) return doc.groupItems[i];
    return null;
  }
  function overlap(a, b) {
    return (
      Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
      Math.max(0, Math.min(a[1], b[1]) - Math.max(a[3], b[3]))
    );
  }

  /** Rebuild a package. `ask` decides about artboards that were changed here.
   * An artboard that is already in the document is replaced in place. */
  function open(bytes, ask) {
    var files = unzip(bytes);
    var manifest = fromJson(fromUtf8(files['manifest.json']));
    if (manifest.format !== FORMAT || !(manifest.pages instanceof Array))
      throw damaged();
    if (manifest.version !== 1)
      throw new Problem(
        say(
          'This file needs a newer version of this script.',
          'Ce fichier demande une version plus récente de ce script.'
        )
      );
    var doc = app.documents.length ? app.activeDocument : null;
    var plans = [];
    var known = 0;
    each(manifest.pages, function (page) {
      var key = manifest.file.id + '/' + page.node.id;
      var old = doc && tagged(doc, key);
      if (old) known++;
      plans.push({ page: page, key: key, old: old });
    });
    // Every question comes before the first change.
    var kept = 0;
    each(plans, function (plan) {
      if (
        plan.old &&
        getTag(plan.old, STATE) !== stateOf(plan.old) &&
        !ask(plan.page.node.name)
      ) {
        plan.skip = true;
        kept++;
      }
    });
    var fresh = !known;
    if (fresh)
      doc = app.documents.add(
        DocumentColorSpace.RGB,
        manifest.pages[0].width,
        manifest.pages[0].height
      );
    var notes = [];
    var made = 0;
    each(plans, function (plan) {
      if (plan.skip) return;
      var page = plan.page;
      var old = plan.old;
      var board = null;
      var bounds;
      if (old) {
        var most = 0;
        each(doc.artboards, function (candidate) {
          var shared = overlap(candidate.artboardRect, old.geometricBounds);
          if (shared > most) {
            most = shared;
            board = candidate;
          }
        });
      }
      if (board) bounds = board.artboardRect;
      else if (fresh && !made) {
        board = doc.artboards[0];
        bounds = board.artboardRect;
      } else {
        var right = -Infinity;
        each(doc.artboards, function (other) {
          right = Math.max(right, other.artboardRect[2]);
        });
        bounds = [right + 100, doc.artboards[0].artboardRect[1]];
      }
      var left = bounds[0];
      var top = bounds[1];
      var layer = null;
      if (!old) {
        layer = doc.layers.add();
        layer.name = page.node.name;
      } else if (old.locked) old.locked = false;
      var builder = new Builder(doc, manifest, files, left, top);
      var holder = (layer || old.parent).groupItems.add();
      try {
        // The artboard itself cuts what reaches past it.
        page.node.clip = undefined;
        var root = builder.draw(holder, page.node, invert(page.node.matrix));
        // The frame itself is the group, so that there is no extra level.
        root.move(holder, ElementPlacement.PLACEBEFORE);
        holder.remove();
        holder = root;
        if (old) holder.move(old, ElementPlacement.PLACEBEFORE);
      } catch (error) {
        // The old artboard is still there.
        holder.remove();
        if (layer) layer.remove();
        throw error;
      }
      var rect = [left, top, left + page.width, top - page.height];
      if (board) board.artboardRect = rect;
      else board = doc.artboards.add(rect);
      board.name = page.node.name;
      setTag(holder, TAG, plan.key);
      setTag(holder, STATE, stateOf(holder));
      each(builder.last, function (entry) {
        if (entry[1].locked) entry[0].locked = true;
        if (entry[1].hidden) entry[0].hidden = true;
      });
      if (old) old.remove();
      made++;
      notes = notes.concat(builder.notes);
    });
    return { made: made, kept: kept, notes: notes, updated: known - kept };
  }

  // --- Illustrator to Calqo --------------------------------------------------

  function Reader(doc) {
    this.doc = doc;
    this.count = 0;
    this.images = {};
    this.files = [];
    this.notes = [];
  }
  Reader.prototype.id = function () {
    this.count++;
    return 'item-' + this.count;
  };
  Reader.prototype.color = function (color) {
    var kind = color.typename;
    var parts;
    if (kind === 'RGBColor') parts = [color.red, color.green, color.blue];
    else if (kind === 'GrayColor') {
      var gray = 255 * (1 - color.gray / 100);
      parts = [gray, gray, gray];
    } else if (kind === 'SpotColor') {
      var full = this.color(color.spot.color);
      if (!full) return null;
      parts = [];
      each([1, 3, 5], function (at) {
        var value = parseInt(full.substr(at, 2), 16);
        parts.push(255 - ((255 - value) * color.tint) / 100);
      });
    } else if (kind === 'CMYKColor' || kind === 'LabColor') {
      parts =
        kind === 'CMYKColor'
          ? app.convertSampleColor(
              ImageColorSpace.CMYK,
              [color.cyan, color.magenta, color.yellow, color.black],
              ImageColorSpace.RGB,
              ColorConvertPurpose.defaultpurpose
            )
          : app.convertSampleColor(
              ImageColorSpace.LAB,
              [color.l, color.a, color.b],
              ImageColorSpace.RGB,
              ColorConvertPurpose.defaultpurpose
            );
    } else return null;
    var out = '#';
    each(parts, function (part) {
      out += hex4(clamp(Math.round(part), 0, 255)).slice(2);
    });
    return out;
  };
  /** Null for a color that only a picture can show. */
  Reader.prototype.paint = function (color, bounds) {
    var self = this;
    if (color.typename !== 'GradientColor') {
      var plain = this.color(color);
      return plain ? { type: 'solid', color: plain, opacity: 1 } : null;
    }
    var radial = color.gradient.type === GradientType.RADIAL;
    var stops = [];
    var lost = false;
    each(color.gradient.gradientStops, function (stop) {
      var value = self.color(stop.color);
      if (!value) lost = true;
      stops.push({
        offset: clamp(stop.rampPoint / 100, 0, 1),
        color: value,
        opacity: clamp(stop.opacity / 100, 0, 1)
      });
    });
    var a = axes(color);
    var w = bounds[2] - bounds[0];
    var h = bounds[1] - bounds[3];
    if (lost || !w || !h) return null;
    stops.sort(function (p, q) {
      return p.offset - q.offset;
    });
    // From the document to the box as a unit square.
    var unit = [1 / w, 0, 0, -1 / h, -bounds[0] / w, bounds[1] / h];
    var s = radial ? 2 : 1;
    // The square goes along the gradient and, downwards, against its side.
    var square = [
      a[0] * s,
      a[1] * s,
      -a[2] * s,
      -a[3] * s,
      a[4] - (radial ? a[0] : 0) + (a[2] * s) / 2,
      a[5] - (radial ? a[1] : 0) + (a[3] * s) / 2
    ];
    var transform = invert(multiply(unit, square));
    return transform
      ? {
          type: 'gradient',
          shape: radial ? 'radial' : 'linear',
          transform: transform,
          stops: stops,
          opacity: 1
        }
      : null;
  };
  Reader.prototype.base = function (item, x, y, w, h) {
    var node = {
      id: this.id(),
      name: item.name || '',
      matrix: [1, 0, 0, 1, round(x), round(y)],
      w: Math.max(0, round(w)),
      h: Math.max(0, round(h))
    };
    if (item.opacity < 100) node.opacity = clamp(item.opacity / 100, 0, 1);
    each(BLENDS, function (blend) {
      if (item.blendingMode === BlendModes[blend[1]]) node.blend = blend[0];
    });
    if (item.locked) node.locked = true;
    return node;
  };
  function contoursOf(paths, left, top) {
    var data = '';
    var straight = true;
    function pair(p) {
      return round(p[0] - left) + ' ' + round(top - p[1]);
    }
    function same(p, q) {
      return Math.abs(p[0] - q[0]) < 1e-4 && Math.abs(p[1] - q[1]) < 1e-4;
    }
    each(paths, function (path) {
      var points = path.pathPoints;
      if (points.length < 2) return;
      function edge(a, b) {
        var line =
          same(a.rightDirection, a.anchor) && same(b.leftDirection, b.anchor);
        if (!line) straight = false;
        data += line
          ? 'L' + pair(b.anchor)
          : 'C' +
            pair(a.rightDirection) +
            ' ' +
            pair(b.leftDirection) +
            ' ' +
            pair(b.anchor);
      }
      data += 'M' + pair(points[0].anchor);
      for (var i = 1; i < points.length; i++) edge(points[i - 1], points[i]);
      if (path.closed) {
        var end = points[points.length - 1];
        if (
          !same(end.rightDirection, end.anchor) ||
          !same(points[0].leftDirection, points[0].anchor)
        )
          edge(end, points[0]);
        data += 'Z';
      }
    });
    return { data: data, straight: straight };
  }
  Reader.prototype.shape = function (item, left, top, mask) {
    var paths = item.typename === 'PathItem' ? [item] : item.pathItems;
    var style = paths[0];
    if (!style) return null;
    if (style.guides) return null;
    var b = item.geometricBounds;
    var node = this.base(
      item,
      b[0] - left,
      top - b[1],
      b[2] - b[0],
      b[1] - b[3]
    );
    var traced = contoursOf(paths, b[0], b[1]);
    if (!traced.data) return null;
    var w = node.w;
    var h = node.h;
    var isBox =
      paths.length === 1 &&
      style.closed &&
      traced.straight &&
      style.pathPoints.length === 4;
    if (isBox)
      each(style.pathPoints, function (point) {
        var x = point.anchor[0] - b[0];
        var y = b[1] - point.anchor[1];
        if (
          (Math.abs(x) > 1e-3 && Math.abs(x - w) > 1e-3) ||
          (Math.abs(y) > 1e-3 && Math.abs(y - h) > 1e-3)
        )
          isBox = false;
      });
    node.type = 'shape';
    node.geometry = isBox
      ? { kind: 'rect' }
      : {
          kind: 'path',
          paths: [
            { rule: style.evenodd ? 'evenodd' : 'nonzero', data: traced.data }
          ]
        };
    node.fills = [];
    if (mask) {
      node.fills.push({ type: 'solid', color: '#000000', opacity: 1 });
      node.mask = 'vector';
      return node;
    }
    if (style.filled) {
      var fill = this.paint(style.fillColor, b);
      if (!fill) return this.picture(item, left, top);
      node.fills.push(fill);
    }
    if (style.stroked && style.strokeWidth > 0) {
      var line = this.paint(style.strokeColor, b);
      if (!line) return this.picture(item, left, top);
      node.stroke = {
        paints: [line],
        weight: round(style.strokeWidth),
        align: 'center'
      };
      if (style.strokeDashes.length) {
        node.stroke.dash = [];
        each(style.strokeDashes, function (dash) {
          node.stroke.dash.push(round(dash));
        });
      }
      if (style.strokeCap === StrokeCap.ROUNDENDCAP) node.stroke.cap = 'round';
      if (style.strokeCap === StrokeCap.PROJECTINGENDCAP)
        node.stroke.cap = 'square';
      if (style.strokeJoin === StrokeJoin.ROUNDENDJOIN)
        node.stroke.join = 'round';
      if (style.strokeJoin === StrokeJoin.BEVELENDJOIN)
        node.stroke.join = 'bevel';
    }
    return node;
  };
  Reader.prototype.segments = function (frame) {
    var self = this;
    var out = [];
    var before = '';
    for (var i = 0; i < frame.characters.length; i++) {
      var letter = frame.characters[i];
      var a = letter.characterAttributes;
      var font = a.textFont;
      var color = a.fillColor;
      var shown =
        color.typename === 'GradientColor'
          ? color.gradient.gradientStops[0].color
          : color;
      var plain = self.color(shown);
      var segment = {
        family: font.family,
        weight: weightOf(font.style),
        size: round(a.size),
        leading: round(a.leading),
        fills: plain ? [{ type: 'solid', color: plain, opacity: 1 }] : []
      };
      if (isSlanted(font.style)) segment.italic = true;
      if (a.tracking) segment.spacing = round((a.tracking / 1000) * a.size);
      if (a.underline) segment.decoration = 'underline';
      else if (a.strikeThrough) segment.decoration = 'strikethrough';
      if (a.capitalization === FontCapsOption.ALLCAPS)
        segment['case'] = 'upper';
      if (a.capitalization === FontCapsOption.SMALLCAPS)
        segment['case'] = 'small-caps';
      var look = toJson(segment);
      if (look !== before) {
        segment.text = '';
        out.push(segment);
        before = look;
      }
      out[out.length - 1].text += letter.contents.replace(/[\r\x03]/g, '\n');
    }
    return out;
  };
  Reader.prototype.text = function (item, left, top) {
    if (
      item.kind === TextType.PATHTEXT ||
      item.orientation === TextOrientation.VERTICAL
    )
      return this.picture(item, left, top);
    var segments = this.segments(item);
    if (!segments.length) return null;
    var lines = item.textRange.paragraphAttributes;
    var size = segments[0].size;
    var lead = segments[0].leading || size * 1.2;
    var m = item.matrix;
    var scale = Math.sqrt(m.mValueA * m.mValueA + m.mValueB * m.mValueB) || 1;
    // Mirrored, slanted or stretched letters are not text in Calqo.
    if (
      Math.abs(m.mValueA - m.mValueD) > 1e-3 * scale ||
      Math.abs(m.mValueB + m.mValueC) > 1e-3 * scale
    )
      return this.picture(item, left, top);
    var cos = m.mValueA / scale;
    var sin = m.mValueB / scale;
    var node = this.base(item, 0, 0, 0, 0);
    node.type = 'text';
    var align = {};
    align[Justification.CENTER] = 'center';
    align[Justification.RIGHT] = 'right';
    each(
      [
        'FULLJUSTIFY',
        'FULLJUSTIFYLASTLINELEFT',
        'FULLJUSTIFYLASTLINERIGHT',
        'FULLJUSTIFYLASTLINECENTER'
      ],
      function (name) {
        align[Justification[name]] = 'justify';
      }
    );
    node.align = align[lines.justification] || 'left';
    if (lines.spaceAfter > 0) node.paragraph = round(lines.spaceAfter);
    var place;
    if (item.kind === TextType.AREATEXT) {
      var points = item.textPath.pathPoints;
      if (points.length !== 4) return this.picture(item, left, top);
      // The corner that is top left before the text is turned.
      var low = Infinity;
      var high = -Infinity;
      var start = Infinity;
      var end = -Infinity;
      each(points, function (point) {
        var x = point.anchor[0] * cos + point.anchor[1] * sin;
        var y = -point.anchor[0] * sin + point.anchor[1] * cos;
        start = Math.min(start, x);
        end = Math.max(end, x);
        low = Math.min(low, y);
        high = Math.max(high, y);
      });
      // Where the first line stands, as far as Illustrator says.
      var down =
        item.firstBaseline === FirstBaselineType.BASELINELEADING
          ? lead / 2 - size * DROP
          : size * (0.95 - DROP) - lead / 2;
      high -= down;
      node.w = round(end - start);
      node.h = round(Math.max(lead, high - low));
      node.resize = 'none';
      place = [start * cos - high * sin, start * sin + high * cos];
    } else {
      var b = item.geometricBounds;
      var count = item.contents.split(/[\r\n\x03]/).length;
      var wide = b[2] - b[0];
      var tall = b[1] - b[3];
      node.h = round(count * lead);
      // The width of a box from that of the turned one around it.
      var c = Math.abs(cos);
      var s = Math.abs(sin);
      node.w = round(
        Math.max(1, c > s ? (wide - node.h * s) / c : (tall - node.h * c) / s)
      );
      node.resize = 'both';
      var before = node.w * ({ center: 0.5, right: 1 }[node.align] || 0);
      var above = lead / 2 + size * DROP;
      place = [
        item.anchor[0] - before * cos - above * sin,
        item.anchor[1] - before * sin + above * cos
      ];
    }
    node.matrix = [
      cos,
      -sin,
      sin,
      cos,
      round(place[0] - left),
      round(top - place[1])
    ];
    node.segments = segments;
    return node;
  };

  /** Draw something that Calqo has no object for. */
  Reader.prototype.picture = function (item, left, top) {
    if (item.hidden) return null;
    var b = item.visibleBounds;
    var w = b[2] - b[0];
    var h = b[1] - b[3];
    if (!(w > 0 && h > 0)) return null;
    var sheet = app.documents.add(DocumentColorSpace.RGB, w, h);
    var bytes;
    try {
      var copy = item.duplicate(
        sheet.layers[0],
        ElementPlacement.PLACEATBEGINNING
      );
      // The opacity stays on the layer in Calqo.
      copy.opacity = 100;
      copy.blendingMode = BlendModes.NORMAL;
      bytes = capture(sheet, copy.visibleBounds, true);
    } finally {
      sheet.close(SaveOptions.DONOTSAVECHANGES);
      app.activeDocument = this.doc;
    }
    var digest = sha256(bytes);
    if (!this.images[digest]) {
      this.images[digest] = {
        type: 'image/png',
        width: pngSize(bytes, 16),
        height: pngSize(bytes, 20)
      };
      this.files.push(['images/' + digest, bytes]);
    }
    var node = this.base(item, b[0] - left, top - b[1], w, h);
    node.type = 'picture';
    node.image = digest;
    if (item.typename !== 'RasterItem' && item.typename !== 'PlacedItem')
      node.notes = [{ code: 'unsupported', detail: item.typename }];
    return node;
  };
  function pngSize(bytes, at) {
    return (
      bytes.charCodeAt(at) * 16777216 +
      bytes.charCodeAt(at + 1) * 65536 +
      bytes.charCodeAt(at + 2) * 256 +
      bytes.charCodeAt(at + 3)
    );
  }
  function capture(doc, bounds, transparent) {
    var options = new ImageCaptureOptions();
    options.antiAliasing = true;
    options.transparency = transparent;
    // Two pixels for a point, unless that would be very large.
    var most = Math.max(bounds[2] - bounds[0], bounds[1] - bounds[3]);
    options.resolution = Math.max(72, Math.min(144, (72 * 4096) / most));
    var file = tempFile('.png');
    try {
      doc.imageCapture(file, bounds, options);
      return readFile(file);
    } finally {
      file.remove();
    }
  }
  Reader.prototype.group = function (item, left, top) {
    var b = item.geometricBounds;
    var node = this.base(
      item,
      b[0] - left,
      top - b[1],
      b[2] - b[0],
      b[1] - b[3]
    );
    node.type = 'group';
    node.children = [];
    var from = item.pageItems.length - 1;
    var cut = null;
    if (item.clipped) {
      cut = item.pageItems[0];
      var first = cut && this.shapeOf(cut);
      if (!first || !first.clipping) return this.picture(item, left, top);
      var mask = this.shape(cut, b[0], b[1], true);
      if (mask) node.children.push(mask);
    }
    for (var i = from; i >= (cut ? 1 : 0); i--) {
      var child = this.item(item.pageItems[i], b[0], b[1]);
      if (child) node.children.push(child);
    }
    return node;
  };
  Reader.prototype.shapeOf = function (item) {
    if (item.typename === 'PathItem') return item;
    return item.typename === 'CompoundPathItem' ? item.pathItems[0] : null;
  };
  Reader.prototype.item = function (item, left, top) {
    if (item.hidden) return null;
    switch (item.typename) {
      case 'PathItem':
      case 'CompoundPathItem':
        return this.shape(item, left, top);
      case 'GroupItem':
        return this.group(item, left, top);
      case 'TextFrame':
        return this.text(item, left, top);
      default:
        return this.picture(item, left, top);
    }
  };
  Reader.prototype.board = function (board) {
    var self = this;
    var rect = board.artboardRect;
    var left = rect[0];
    var top = rect[1];
    var children = [];
    function add(items) {
      for (var i = items.length - 1; i >= 0; i--) {
        var item = items[i];
        if (item.hidden || !overlap(rect, item.visibleBounds)) continue;
        // The group that stands for an artboard from Calqo.
        if (item.typename === 'GroupItem' && getTag(item, TAG)) {
          add(item.pageItems);
          continue;
        }
        var node = self.item(item, left, top);
        if (node) children.push(node);
      }
    }
    function visit(layers) {
      for (var i = layers.length - 1; i >= 0; i--) {
        if (!layers[i].visible) continue;
        add(layers[i].pageItems);
        visit(layers[i].layers);
      }
    }
    visit(this.doc.layers);
    var w = rect[2] - left;
    var h = top - rect[3];
    var bytes = capture(this.doc, rect, false);
    return {
      page: {
        node: {
          id: this.id(),
          name: board.name,
          type: 'frame',
          matrix: [1, 0, 0, 1, 0, 0],
          w: w,
          h: h,
          clip: true,
          fills: [{ type: 'solid', color: '#ffffff', opacity: 1 }],
          children: children
        },
        width: w,
        height: h,
        render: { width: pngSize(bytes, 16), height: pngSize(bytes, 20) }
      },
      render: bytes
    };
  };
  /** The artboards with these numbers as a package. */
  function save(doc, numbers) {
    var reader = new Reader(doc);
    var pages = [];
    var renders = [];
    each(numbers, function (index) {
      var made = reader.board(doc.artboards[index]);
      renders.push(['render/' + pages.length + '.png', made.render]);
      pages.push(made.page);
    });
    var manifest = {
      format: FORMAT,
      version: 1,
      from: 'figma',
      app: 'illustrator',
      created: '',
      file: { id: 'illustrator', name: doc.name.replace(/\.[^.]*$/, '') },
      pages: pages,
      images: reader.images
    };
    return zip(
      [['manifest.json', toJson(manifest)]].concat(renders, reader.files)
    );
  }

  // --- Window ----------------------------------------------------------------

  /** The document in points from its own corner, whatever the user has set. */
  function measured(task) {
    var before = app.coordinateSystem;
    app.coordinateSystem = CoordinateSystem.DOCUMENTCOORDINATESYSTEM;
    try {
      return task();
    } finally {
      app.coordinateSystem = before;
    }
  }
  function chooseBoards(doc) {
    var window = new Window(
      'dialog',
      say('Save for Calqo', 'Enregistrer pour Calqo')
    );
    window.alignChildren = 'fill';
    var list = window.add('listbox', undefined, [], { multiselect: true });
    list.preferredSize = [320, 200];
    each(doc.artboards, function (board) {
      list.add('item', board.name);
    });
    list.selection = [doc.artboards.getActiveArtboardIndex()];
    var buttons = window.add('group');
    buttons.alignment = 'right';
    buttons.add('button', undefined, say('Cancel', 'Annuler'), {
      name: 'cancel'
    });
    buttons.add('button', undefined, say('Save…', 'Enregistrer…'), {
      name: 'ok'
    });
    if (window.show() !== 1 || !list.selection) return [];
    var out = [];
    each(list.selection, function (entry) {
      out.push(entry.index);
    });
    return out;
  }
  function runSave() {
    var doc = app.activeDocument;
    var boards = chooseBoards(doc);
    if (!boards.length) return;
    var name = doc.name.replace(/\.[^.]*$/, '') + '.calqo-figma.zip';
    var file = new File(
      Folder.desktop + '/' + encodeURIComponent(name)
    ).saveDlg(say('Save for Calqo', 'Enregistrer pour Calqo'));
    if (!file) return;
    writeFile(file, save(doc, boards));
    alert(
      say(
        'Saved. In Calqo, choose File > Open design file.',
        'Enregistré. Dans Calqo, choisissez Fichier > Ouvrir un fichier de design.'
      )
    );
  }
  function runOpen() {
    var file = File.openDialog(
      say('Open a file from Calqo', 'Ouvrir un fichier de Calqo')
    );
    if (!file) return;
    var result = open(readFile(file), function (name) {
      return confirm(
        say(
          '“' + name + '” was changed in Illustrator. Replace it?',
          '« ' + name + ' » a été modifié dans Illustrator. Le remplacer ?'
        )
      );
    });
    var lines = [
      say('Artboards: ', 'Plans de travail : ') + result.made,
      say(
        'Use File > Save As to keep it as an Illustrator file.',
        'Utilisez Fichier > Enregistrer sous pour garder un fichier Illustrator.'
      )
    ];
    if (result.notes.length)
      lines = lines.concat('', result.notes.slice(0, 20));
    if (result.notes.length > 20) lines.push('+ ' + (result.notes.length - 20));
    alert(lines.join('\n'));
  }
  function run() {
    var window = new Window('dialog', 'Calqo');
    window.alignChildren = 'fill';
    var toCalqo = window.add(
      'button',
      undefined,
      say('Save for Calqo…', 'Enregistrer pour Calqo…')
    );
    var fromCalqo = window.add(
      'button',
      undefined,
      say('Open a file from Calqo…', 'Ouvrir un fichier de Calqo…')
    );
    window.add('button', undefined, say('Close', 'Fermer'), { name: 'cancel' });
    toCalqo.enabled = app.documents.length > 0;
    toCalqo.onClick = function () {
      window.close(3);
    };
    fromCalqo.onClick = function () {
      window.close(4);
    };
    var choice = window.show();
    try {
      if (choice === 3) measured(runSave);
      if (choice === 4) measured(runOpen);
    } catch (error) {
      alert(
        error instanceof Problem
          ? error.message
          : say('Something went wrong: ', 'Une erreur est survenue : ') +
              error.message
      );
    }
  }

  // The tests call the parts without a window.
  if (typeof calqoTest === 'object') {
    calqoTest.open = open;
    calqoTest.save = save;
    calqoTest.sha256 = sha256;
    calqoTest.fromJson = fromJson;
    calqoTest.run = run;
  } else run();
})();
