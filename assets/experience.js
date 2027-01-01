/*! qrcode-generator 1.4.4 | https://github.com/kazuhikoarase/qrcode-generator

MIT License

Copyright (c) 2009 Kazuhiko Arase

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(() => {
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(row * cellSize, col * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();
  if (typeof window !== 'undefined') window.MMMQRCode = qrcode;
})();

;
/* The pressing travels in the fragment. Received records are kept only on demand. */
(() => {
  'use strict';
  if (typeof window === 'undefined') return;

  const PALETTES = {
    paper: ['Warm paper', '#f5ead0', '#29231d', '#b0472b', '#ddb885'],
    coral: ['Coral', '#ffab92', '#341d22', '#9b3052', '#f56b60'],
    mint: ['Mint', '#b7e6cb', '#162c2a', '#146b65', '#67bfa4'],
    violet: ['Lavender', '#d9c9fc', '#2d214d', '#5e46a0', '#a38bde'],
    blue: ['Sky blue', '#a9d9fa', '#142944', '#245a8d', '#73a9dd'],
  };
  const MAX_NAME = 52;
  const MAX_NOTE = 96;
  const MAX_FRAGMENT = 1200;
  const MAX_URL = 1400;
  const MAX_SAVED = 24;
  const STORE = 'mmm.received-records.1';
  const ID = /^[\w-]{1,32}$/;
  let volatileRecords;

  // A share link stays printable even with non-Latin text. Strip control and
  // bidi override characters while preserving normal script and emoji joiners.
  function plain(value, max) {
    if (typeof value !== 'string') return '';
    return value.slice(0, max)
      .replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .trim();
  }

  function color(value) {
    return typeof value === 'string' && Object.hasOwn(PALETTES, value) ? value : 'paper';
  }

  function packNote(note) {
    const bytes = new TextEncoder().encode(note);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function unpackNote(value) {
    if (!value || value.length > MAX_NOTE * 4 || !/^[\w-]+$/.test(value)) return '';
    try {
      const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      return plain(new TextDecoder('utf-8', { fatal: true }).decode(bytes), MAX_NOTE);
    } catch {
      return '';
    }
  }

  function readRecord(hash, song) {
    if (typeof hash !== 'string' || hash.length > MAX_FRAGMENT || !/^#(?:record|tape)=/.test(hash))
      return null;
    const args = new URLSearchParams(hash.slice(1));
    const tracks = args.get('record') ?? args.get('tape') ?? '';
    const ids = [...new Set(tracks.split(',').filter(Boolean))].slice(0, 20);
    const available = ids.filter((id) => ID.test(id) && song(id));
    return {
      name: plain(args.get('name'), MAX_NAME) || 'My record',
      ids: available,
      missing: ids.length - available.length,
      dedication: unpackNote(args.get('d')),
      color: color(args.get('c')),
    };
  }

  function httpUrl(value) {
    try {
      const url = new URL(value);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
        return url;
    } catch {
      // Invalid URLs cannot be shared or printed as codes.
    }
    return null;
  }

  function cleanRecord(draft) {
    if (!draft || !Array.isArray(draft.ids)) return null;
    const ids = [...new Set(draft.ids.slice(0, 20).filter((id) => typeof id === 'string' && ID.test(id)))];
    if (!ids.length) return null;
    return {
      name: plain(draft.name, MAX_NAME) || 'For you',
      ids,
      dedication: plain(draft.dedication, MAX_NOTE),
      color: color(draft.color),
    };
  }

  function recordLink(base, draft, include = false) {
    const url = httpUrl(base);
    const record = cleanRecord(draft);
    if (!url || !record) return null;
    url.search = '';
    // Leaving ID separators literal keeps the code smaller and remains
    // compatible with existing record links.
    url.hash = 'record=' + record.ids.join(',') + '&' + new URLSearchParams({ name: record.name });
    if (include && record.dedication) url.hash += '&d=' + packNote(record.dedication);
    if (include && record.color !== 'paper') url.hash += '&c=' + record.color;
    return url.hash.length <= MAX_FRAGMENT && url.href.length <= MAX_URL ? url.href : null;
  }

  function savedRecords() {
    if (volatileRecords) return volatileRecords;
    try {
      const raw = window.localStorage.getItem(STORE);
      if (!raw || raw.length > 64000) return [];
      const entries = JSON.parse(raw);
      return Array.isArray(entries) ? entries.slice(0, MAX_SAVED).map(cleanRecord).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function storeRecords(records) {
    try {
      window.localStorage.setItem(STORE, JSON.stringify(records));
      volatileRecords = undefined;
      return true;
    } catch {
      volatileRecords = records;
      return false;
    }
  }

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  function button(label, action) {
    const node = element('button', 's-btn', label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function paintColor(node, key) {
    const [, stock, ink, accent, shade] = PALETTES[color(key)];
    node.style.setProperty('--pressing-stock', stock);
    node.style.setProperty('--pressing-ink', ink);
    node.style.setProperty('--pressing-accent', accent);
    node.style.setProperty('--pressing-shade', shade);
  }

  function mountCollection(body, song, openRecord) {
    const section = element('section', 'pressing-collection');
    const heading = element('h3', '', 'Received records');
    heading.tabIndex = -1;
    const status = element('p', 'pressing-status');
    status.setAttribute('role', 'status');
    const items = element('div', 'pressing-collection__items');
    function draw(records) {
      items.replaceChildren();
      if (!records.length) items.append(element('p', 's-dim', 'No received records saved.'));
      for (const [index, record] of records.entries()) {
        const row = element('div', 'pressing-collection__row');
        paintColor(row, record.color);
        const open = button(record.name, () => {
          const ids = record.ids.filter(song);
          openRecord({ ...record, ids, missing: record.ids.length - ids.length });
        });
        open.className = 'pressing-collection__open';
        open.append(element('small', '', record.dedication || (record.ids.length + (record.ids.length === 1 ? ' track' : ' tracks'))));
        const remove = button('Remove', () => {
          const key = JSON.stringify(record);
          const remaining = savedRecords().filter((entry) => JSON.stringify(entry) !== key);
          const persisted = storeRecords(remaining);
          draw(remaining);
          (items.querySelectorAll('.pressing-collection__open')[index] ||
            items.querySelector('.pressing-collection__open') || heading).focus();
          status.textContent = persisted ? 'Record removed.' : 'Record removed for this visit.';
        });
        remove.setAttribute('aria-label', 'Remove ' + record.name + ' from received records');
        row.append(open, remove);
        items.append(row);
      }
    }
    const records = savedRecords();
    if (!records.length) return;
    draw(records);
    section.append(heading, items, status);
    body.append(section);
  }

  function mount({ body, cover, draft, incoming, base, actions, commit }) {
    const panel = element('section', 'pressing-details');
    const dedication = element('p', 'pressing-dedication');
    const status = element('p', 'pressing-status');
    status.setAttribute('role', 'status');
    const fallback = element('input', 's-name pressing-copy');
    fallback.readOnly = true;
    fallback.hidden = true;
    fallback.setAttribute('aria-label', 'Record link');
    const include = element('input');
    include.type = 'checkbox';

    function refreshPreview() {
      const note = plain(draft.dedication, MAX_NOTE);
      paintColor(cover, draft.color);
      paintColor(panel, draft.color);
      dedication.textContent = note;
      dedication.hidden = !note;
    }

    if (!incoming) {
      const label = element('label', 'pressing-field');
      const field = element('textarea', 'pressing-note');
      field.rows = 2;
      field.maxLength = MAX_NOTE;
      field.placeholder = 'This one made me think of you.';
      field.value = plain(draft.dedication, MAX_NOTE);
      field.addEventListener('input', () => {
        draft.dedication = field.value;
        refreshPreview();
        commit('dedication');
      });
      label.append(element('span', '', 'Dedication'), field);

      const colors = element('fieldset', 'pressing-colors');
      colors.append(element('legend', '', 'Label color'));
      for (const [key, [name, stock]] of Object.entries(PALETTES)) {
        const option = element('label', 'pressing-color');
        const radio = element('input');
        radio.type = 'radio';
        radio.name = 'mmm-pressing-color';
        radio.value = key;
        radio.checked = color(draft.color) === key;
        radio.addEventListener('change', () => {
          draft.color = key;
          refreshPreview();
          commit('color');
        });
        const dot = element('span');
        dot.style.backgroundColor = stock;
        option.append(radio, dot, element('span', 'pressing-color__name', name));
        option.title = name;
        colors.append(option);
      }
      panel.append(label, colors);
    } else {
      panel.classList.add('pressing-details--received');
      panel.append(dedication);
    }

    const optIn = element('label', 'pressing-include');
    optIn.append(include, document.createTextNode('Include dedication and color when sharing'));
    panel.append(optIn);
    actions.before(panel);
    actions.after(status, fallback);
    refreshPreview();

    function shareUrl() {
      fallback.hidden = true;
      const url = recordLink(base, draft, include.checked);
      if (!url) status.textContent = 'This record link is too long to share.';
      return url;
    }

    const copy = button('Copy link', async () => {
      const url = shareUrl();
      if (!url) return;
      try {
        await window.navigator.clipboard.writeText(url);
        status.textContent = 'Link copied.';
      } catch {
        fallback.value = url;
        fallback.hidden = false;
        fallback.focus();
        fallback.select();
        status.textContent = 'Select and copy this link.';
      }
    });
    const download = button('Download share image', async () => {
      const url = shareUrl();
      if (!url) return;
      download.disabled = true;
      try {
        await downloadImage(draft, include.checked, url);
        status.textContent = 'Share image ready.';
      } catch {
        status.textContent = 'Could not make a share image. You can still copy the link.';
      } finally {
        download.disabled = false;
      }
    });
    copy.disabled = download.disabled = include.disabled = !draft.ids.length;
    actions.append(copy, download);

    if (incoming) {
      const save = button('Save to collection', () => {
        const entry = cleanRecord(draft);
        const records = savedRecords();
        if (!entry) return;
        if (records.some((record) => JSON.stringify(record) === JSON.stringify(entry))) {
          status.textContent = 'This record is already in your collection.';
          return;
        }
        if (records.length >= MAX_SAVED) {
          status.textContent = 'Collection is full. Remove a received record to make room.';
          return;
        }
        const persisted = storeRecords([entry, ...records]);
        status.textContent = persisted ? 'Record saved to your collection.' : 'Record saved for this visit.';
      });
      save.disabled = !draft.ids.length;
      actions.append(save);
    }

    function clearShareStatus(event) {
      if (event.target.closest?.('.s-name, .pressing-details')) {
        fallback.hidden = true;
        status.textContent = '';
      }
    }
    // Clear stale fallback links without retaining this record on the shelf body
    // after the active view changes. Name inputs are owned by experience.js.
    panel.addEventListener('input', clearShareStatus);
    body.querySelector('.s-name')?.addEventListener('input', clearShareStatus);
  }

  function drawQr(ctx, href, x, y, targetSize) {
    if (!href || href.length > MAX_URL || !window.MMMQRCode) throw new Error('QR unavailable');
    const code = window.MMMQRCode(0, 'M');
    // URL.href and our fragments serialize to ASCII.
    code.addData(href);
    code.make();
    const count = code.getModuleCount();
    const step = Math.floor(targetSize / (count + 8));
    if (!step) throw new Error('QR is larger than the canvas');
    const size = step * (count + 8);
    const offset = Math.floor((targetSize - size) / 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x, y, targetSize, targetSize);
    ctx.fillStyle = '#111';
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (code.isDark(row, column))
          ctx.fillRect(x + offset + (column + 4) * step, y + offset + (row + 4) * step, step, step);
      }
    }
  }

  function wrapText(ctx, value, x, y, width, lineHeight, maxLines) {
    let line = '';
    const lines = [];
    for (const word of value.split(' ')) {
      if (line && ctx.measureText(line + ' ' + word).width > width) {
        lines.push(line);
        line = '';
      }
      line += (line ? ' ' : '') + word;
    }
    if (line) lines.push(line);
    lines.slice(0, maxLines).forEach((text, index) =>
      ctx.fillText(text + (index === maxLines - 1 && lines.length > maxLines ? '…' : ''), x, y + index * lineHeight, width));
  }

  async function downloadImage(draft, include, href) {
    const record = cleanRecord(draft);
    const [, stock, ink, accent, shade] = PALETTES[include ? record.color : 'paper'];
    const canvas = element('canvas');
    canvas.width = canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = stock;
    ctx.fillRect(0, 0, 1200, 1200);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(44, 44, 1112, 1112);
    ctx.fillStyle = ink;
    ctx.font = '700 24px monospace';
    ctx.fillText('MONDAY MUSIC MIX', 80, 117);
    ctx.textAlign = 'right';
    ctx.fillText('PERSONAL RECORD', 1120, 117);
    ctx.textAlign = 'left';
    ctx.beginPath();
    ctx.moveTo(80, 145);
    ctx.lineTo(1120, 145);
    ctx.stroke();

    const disc = (radius, fill, stroke) => {
      ctx.beginPath();
      ctx.arc(421, 627, radius, 0, Math.PI * 2);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    };
    disc(334, ink);
    for (let radius = 164; radius < 326; radius += 9) disc(radius, null, '#ffffff32');
    disc(142, shade);
    disc(121, null, accent);
    disc(13, stock);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.font = 'italic bold 78px Georgia, serif';
    ctx.fillText('A', 420, 599);
    ctx.font = '700 20px monospace';
    ctx.fillText(record.ids.length + (record.ids.length === 1 ? ' TRACK' : ' TRACKS'), 420, 691);
    ctx.textAlign = 'left';

    ctx.fillStyle = ink;
    ctx.font = 'italic 76px Georgia, serif';
    wrapText(ctx, record.name, 80, 218, 1040, 58, 2);
    drawQr(ctx, href, 758, 632, 360);
    ctx.fillStyle = ink;
    ctx.font = '700 23px monospace';
    ctx.fillText('SCAN TO LISTEN', 758, 1033);
    ctx.font = 'italic 33px Georgia, serif';
    if (include && record.dedication)
      wrapText(ctx, record.dedication, 82, 1017, 640, 36, 3);
    else
      ctx.fillText('A mix for you.', 82, 1017);
    ctx.font = '20px monospace';
    ctx.fillText(new URL(href).host.toUpperCase(), 80, 1120, 1020);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG unavailable');
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = 'MMM-personal-record.png';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function printSleeve() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    const front = document.querySelector('.inlay__panel--front');
    if (!front?.append || front.querySelector?.('.pressing-print-qr')) return;
    const canonical = document.querySelector('link[rel="canonical"]');
    const url = httpUrl(canonical?.href);
    if (!url) return;
    url.hash = '';
    url.search = '';
    try {
      const canvas = element('canvas', 'pressing-print-qr');
      canvas.width = canvas.height = 320;
      canvas.setAttribute('aria-hidden', 'true');
      drawQr(canvas.getContext('2d'), url.href, 0, 0, canvas.width);
      front.append(canvas);
    } catch {
      // The sleeve remains printable if canvas or QR support is unavailable.
    }
  }

  window.MMMPressing = Object.freeze({ readRecord, recordLink, mount, mountCollection, printSleeve });
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    if (document.readyState === 'loading') document.addEventListener?.('DOMContentLoaded', printSleeve, { once: true });
    else printSleeve();
  }
})();

;
/* Private, device-local listening shelf. Catalog paths are relative to the site root. */
(() => {
  'use strict';
  const base = new URL('../', document.currentScript.src);
  const records = (window.MMMRecords || []).map((m) => ({
    ...m,
    url: new URL(m.url, base).href,
    cover: new URL(m.cover, base).href,
    thumb: new URL(m.thumb || m.cover, base).href,
  }));
  if (!records.length) return;
  const songs = records.flatMap((m) =>
    m.tracks.map((t, i) => ({
      ...t,
      m,
      i,
      id: m.videoIds[i],
      row: m.rows[i] + 1,
      keep: `track:${m.slug}:${m.rows[i] + 1}:${m.videoIds[i]}`,
      seconds: m.durations[i] || 210,
      url: m.url + '#t=' + (m.rows[i] + 1),
    })),
  );
  const song = (id) => songs.find((t) => t.id === id);
  const record = (slug) => records.find((m) => m.slug === slug);
  // Saves identify a track's occurrence in the archive, not just its YouTube
  // recording. Old saves without a location keep their original first match.
  function trackOccurrence(key) {
    const match = /^track:([^:]+):(\d+):([^:]+)$/.exec(key);
    return match ? { slug: match[1], row: Number(match[2]), id: match[3] } : null;
  }
  function savedTrack(key) {
    const occurrence = trackOccurrence(key);
    if (!occurrence) return song(key);
    const matches = songs.filter(t => t.m.slug === occurrence.slug && t.id === occurrence.id);
    // A reorder may move the same recording within its mix. Follow it only
    // when that destination is unambiguous; never substitute another video.
    return matches.find(t => t.row === occurrence.row) || (matches.length === 1 ? matches[0] : undefined);
  }
  const saveIdentity = (key) => savedTrack(key)?.keep || key;
  const knownSave = (key) => savedTrack(key) || record(key) || record(trackOccurrence(key)?.slug);
  const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const texts = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);
  const adding = (value, id) => (texts(value).includes(id) ? texts(value) : [...texts(value), id]);
  const without = (value, id) => texts(value).filter((v) => v !== id);

  // An object in localStorage that several tabs may have open. A change is a
  // small edit made to the latest stored copy, never this tab's own copy
  // written back, so one tab can't undo what another did. Edits that storage
  // refuses wait here, count in every read, and are tried again each time.
  function storedObject(name) {
    let good = null;
    let had = false;
    let refused = false;
    let waiting = [];
    function fetch() {
      let text;
      try {
        text = localStorage.getItem(name);
        refused = false;
      } catch {
        refused = true;
        return;
      }
      if (text === null) {
        // The person cleared it, and what was still waiting with it.
        if (good) waiting = [];
        good = null;
        return;
      }
      try {
        const found = JSON.parse(text);
        if (isObject(found)) {
          good = found;
          had = true;
        }
      } catch {
        // Damaged: go on with the last copy this tab could read.
      }
    }
    function settle() {
      store.now = JSON.parse(JSON.stringify(good || {}));
      if (!waiting.length) return;
      for (const { edit } of waiting) edit(store.now);
      try {
        localStorage.setItem(name, JSON.stringify(store.now));
        good = store.now;
        had = true;
        waiting = [];
      } catch {
        // Full or blocked. The edits stay in `waiting`.
      }
    }
    const store = {
      name,
      now: {},
      isVolatile: () => refused || waiting.length > 0,
      wasCleared: () => had && !good,
      forget() {
        waiting = [];
      },
      read() {
        fetch();
        settle();
      },
      // An edit with a kind replaces a waiting one of the same kind.
      change(edit, kind) {
        fetch();
        waiting = waiting.filter((item) => !kind || item.kind !== kind);
        waiting.push({ edit, kind });
        settle();
      },
    };
    return store;
  }

  // Settings and what has been playing. Written every few seconds during a song.
  const shelf = storedObject('mmm.shelf.1');
  // What a person keeps on purpose. Only their own clicks write it, because two
  // tabs that write one key in the same instant can still lose a change.
  const library = storedObject('mmm.collection.1');
  // The collection used to be part of the shelf, and a tab opened before the
  // change still writes it there. Bring it over once, and later any heart that
  // is new there. `seen` lists the hearts that no longer count there: they were
  // brought over, or changed here since. The old fields stay as they are.
  const seen = new Set();
  function bringOver() {
    const has = Object.keys(library.now).length > 0;
    const here = texts(library.now.seen);
    here.forEach((id) => seen.add(id));
    const hearts = texts(shelf.now.saved);
    const { editions, pressings, record, tape, name, dedication, color } = shelf.now;
    const old = { editions, pressings, record, tape, name, dedication, color };
    if (has ? hearts.every((id) => here.includes(id)) : !hearts.length && !Object.values(old).some(Boolean)) return;
    // Once a person has cleared the collection, the old copy is only marked as seen.
    const cleared = library.wasCleared();
    const late = cleared ? [] : hearts.filter((id) => !seen.has(id));
    library.change((m) => {
      if (!cleared && !Object.keys(m).length) Object.assign(m, old);
      m.saved = late.filter((id) => !texts(m.seen).includes(id)).reduce(adding, texts(m.saved));
      m.seen = hearts.reduce(adding, texts(m.seen));
    });
  }
  let saved, savedIdentities, recent;
  function load() {
    shelf.read();
    library.read();
    bringOver();
    derive();
  }
  function derive() {
    saved = new Set(texts(library.now.saved));
    savedIdentities = new Set([...saved].map(saveIdentity));
    recent = texts(shelf.now.recent).filter(song).slice(0, 40);
  }
  function editShelf(edit, kind) {
    shelf.change(edit, kind);
    derive();
  }
  function editLibrary(edit, kind) {
    load();
    library.change(edit, kind);
    derive();
  }
  load();
  function paper() {
    document.documentElement.classList.toggle('paper', Boolean(shelf.now.paper));
  }
  paper();
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (label, fn, cls = 's-btn') => {
    const node = el('button', cls, label);
    node.type = 'button';
    node.addEventListener('click', fn);
    return node;
  };
  // Drawn from the sprite build.js puts in every page.
  const icon = (name, cls = '') => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'icon ' + cls);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.append(document.createElementNS(ns, 'use'));
    svg.firstChild.setAttribute('href', '#icon-' + name);
    return svg;
  };
  const art = (m) => {
    const img = el('img', 's-art');
    img.alt = '';
    img.src = m.thumb;
    img.onerror = () => {
      img.onerror = null;
      img.src = m.cover;
    };
    return img;
  };
  const playButton = (label, fn, cls) => {
    const node = button(label, fn, cls + ' s-with-icon');
    node.prepend(icon('play'));
    return node;
  };
  const link = (text, url) => {
    const node = el('a', 's-link', text);
    node.href = url;
    node.addEventListener('click', () => panel.close());
    return node;
  };
  function heart(id, title) {
    const node = button(
      '',
      () => {
        const identity = saveIdentity(id);
        // Capture the intended action once. A refused storage write may be
        // replayed later against a newer collection from another tab.
        const removing = savedIdentities.has(identity);
        editLibrary((m) => {
          const current = texts(m.saved);
          m.saved = removing
            ? current.filter(key => saveIdentity(key) !== identity)
            : current.some(key => saveIdentity(key) === identity) ? current : adding(current, id);
          m.seen = adding(m.seen, id);
          // Prevent an old open tab from restoring a removed legacy heart.
          const track = savedTrack(id);
          if (track && song(track.id) === track) m.seen = adding(m.seen, track.id);
        });
        refreshHearts();
        if (panel.open && (view === 'Collection' || (view === 'Vinyl' && !incoming))) render();
      },
      's-heart',
    );
    node.append(icon('heart', 's-heart-icon'));
    node.dataset.keep = id;
    node.dataset.title = title;
    paintHeart(node);
    return node;
  }
  function paintHeart(node) {
    const on = savedIdentities.has(saveIdentity(node.dataset.keep));
    node.setAttribute('aria-pressed', String(on));
    node.title = (on ? 'Remove from collection' : 'Save to collection') + ' · ' + node.dataset.title;
    node.setAttribute('aria-label', node.title);
  }
  function refreshHearts() {
    document.querySelectorAll('[data-keep]').forEach(paintHeart);
  }
  function queueHeart(queue, index, title) {
    const id = queue.videoIds[index];
    const key = queue.keepIds?.[index];
    if (trackOccurrence(key)?.id === id) return heart(key, title);
    const row = (queue.rows?.[index] ?? index) + 1;
    return heart(record(queue.slug) ? `track:${queue.slug}:${row}:${id}` : id, title);
  }
  const panel = el('dialog', 'shelf');
  panel.setAttribute('aria-label', 'Your collection');
  const tabs = el('div', 's-tabs'),
    body = el('div', 's-body');
  const close = button('×', () => panel.close(), 's-close');
  close.setAttribute('aria-label', 'Close your collection');
  panel.append(close, tabs, body);
  panel.addEventListener('keydown', (e) => {
    e.stopPropagation();
    // The close button receives focus on entry. Allow immediate keyboard browsing.
    if (view === 'Crate' && !e.defaultPrevented && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      body
        .querySelector(
          e.key === 'ArrowLeft' ? '[aria-label="Previous sleeve"]' : '[aria-label="Next sleeve"]',
        )
        ?.click();
    }
  });
  panel.addEventListener('click', (e) => {
    if (e.target === panel) {
      const r = panel.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        panel.close();
    }
  });
  const views = { Collection: collection, Crate: crate, Radio: radio, Vinyl: personalRecord, Years: years };
  let view = 'Collection',
    player,
    pending,
    current,
    started,
    behind = false,
    lastWrite = 0;
  function render() {
    behind = false;
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.textContent === view));
    body.replaceChildren();
    views[view]();
  }
  function open(name) {
    load();
    view = name;
    render();
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
  }
  function play(m, i = 0, offset = 0) {
    panel.close();
    pending = offset ? { id: m.videoIds[i], offset } : null;
    player.tuneIn(m, i);
  }
  function row(t, action) {
    const item = el('div', 's-row');
    const label = link(t.title, t.url);
    label.append(el('small', '', t.artist + ' · No.' + t.m.number));
    const start = button('', action || (() => play(t.m, t.i)), 's-play');
    start.append(icon('play'));
    start.setAttribute('aria-label', 'Play ' + t.title);
    item.append(art(t.m), label, heart(t.keep, t.title), start);
    return item;
  }
  function cuts(m) {
    // From this mix, even when an earlier entry has the same recording.
    return songs.filter((t) => t.m === m);
  }
  function deepCuts(pool, count) {
    const weights = pool.map(t => ({
      t, rank: Math.random() + (recent.includes(t.id) ? 3 : 0) + (savedIdentities.has(t.keep) ? 1 : 0)
        + (t.i === 0 ? .8 : 0) + Math.min(4, Number(shelf.now.spins?.[t.id]) || 0),
    }));
    const chosen = [];
    for (const {t} of weights.sort((a,b) => a.rank-b.rank)) {
      if (!chosen.some(c => c.m === t.m || artistKey(c) === artistKey(t) || songKey(c) === songKey(t))) chosen.push(t);
      if (chosen.length === count) break;
    }
    return chosen;
  }
  function connections(m) {
    const local = cuts(m);
    const artists = new Set(local.map(artistKey));
    const titles = new Set(local.map(songKey));
    const tags = stations.filter(s => s.ids.some(id => m.videoIds.includes(id)));
    const recommendations = [];
    for (const other of records) {
      if (other.slug === m.slug) continue;
      let best;
      for (const t of cuts(other)) {
        const sameArtist = artists.has(artistKey(t));
        const version = titles.has(songKey(t)) && /cover|remix|originally by/i.test(t.title + local.find(x => songKey(x)===songKey(t))?.title);
        const stationsInCommon = tags.filter(s => s.ids.includes(t.id));
        const score = (sameArtist ? 5 : 0) + (version ? 7 : 0) + stationsInCommon.length;
        if (!score || best?.score >= score) continue;
        const reason = version ? 'Another version' : sameArtist ? 'More from ' + t.artist : stationsInCommon[0].name;
        // The row already names the artist, so a label would only repeat it.
        best = {score,reason,t,label: version || !sameArtist ? reason : ''};
      }
      if (best) recommendations.push(best);
    }
    const picks = [];
    for (const pick of recommendations.sort((a,b) => b.score-a.score)) {
      if (!picks.some(p => p.reason===pick.reason || p.t.id===pick.t.id)) picks.push(pick);
      if (picks.length === 3) break;
    }
    return picks;
  }
  function discover(scope,m) {
    const more = scope.querySelector('.mix-more');
    if (!more) return;
    const picks = connections(m);
    if (!picks.length) return;
    const rail = el('section','s-connections');
    rail.append(el('h2','','Follow the sound'));
    for (const {t,label} of picks) {
      const box = el('div');
      if (label) box.append(el('p','eyebrow',label));
      box.append(row(t));
      rail.append(box);
    }
    more.before(rail);
  }
  function archivePicks(target) {
    const section = el('section','s-discover');
    const cover = el('div','s-find');
    const action = el('div','s-actions');
    let set = [];
    function refresh() {
      set = deepCuts(songs.filter(t => !set.includes(t)), 3);
      cover.replaceChildren(...set.map((t,i) => row(t,()=>session('Deep cuts',set.slice(i)))));
    }
    refresh();
    action.append(button('Another three',refresh),button('Surprise me',()=>{
      cursor = Math.floor(Math.random()*records.length);
      open('Crate');
    }));
    section.append(el('h2','','Deep cuts'),el('p','s-dim','Three songs you’ve played less often here.'),cover,action);
    target.before(section);
  }

  // Each quarter has one collectible, with a stable sequence across visits.
  // Only published IDs enter the collection. Saving is always explicit.
  function edition(date) {
    const {season} = program(date);
    const i = seasons.indexOf(season);
    const year = date.getFullYear() + (date.getMonth() === 11 ? 1 : 0);
    const name = season[0]+' '+year+' · '+season[1];
    const sets = season[3].map(n => stations[n]);
    const selected = [];
    for (let j=0; j<12; j++) {
      const group = sets[Math.floor(j/3)];
      const part = group.parts[j%3];
      for (let k=0;k<part.length;k++) {
        const t = song(part[(year*3+j+k)%part.length]);
        if (!t || selected.some(x=>artistKey(x)===artistKey(t)||songKey(x)===songKey(t))) continue;
        selected.push(t);
        break;
      }
    }
    return {name, hue:season[2], color:['blue','mint','paper','coral'][i], ids:selected.map(t=>t.id)};
  }
  let paintEdition = () => {};
  function seasonalShelf(target) {
    const e = edition(new Date());
    if (e.ids.length<8) return;
    const section = el('section','s-season');
    const artBox = el('div','s-season-art');
    const copy = el('div');
    section.style.setProperty('--wax', e.hue);
    artBox.append(platter(song(e.ids[0])),art(song(e.ids[0]).m));
    const actions = el('div','s-actions');
    const kept = () => texts(library.now.editions).includes(e.name);
    const save = button('',()=>{
      const change = kept() ? without : adding;
      editLibrary((m) => {
        m.editions = change(m.editions, e.name);
        m.pressings = {...m.pressings, [e.name]: {name:e.name,color:e.color,ids:e.ids}};
        if (change === without) delete m.pressings[e.name];
      });
      paint();
    });
    paintEdition = paint;
    function paint() {
      save.textContent = kept() ? '✓ Collected' : 'Collect pressing';
      save.setAttribute('aria-pressed',String(kept()));
    }
    paint();
    actions.append(playButton('Play edition',()=>session(e.name,e.ids.map(song)), 's-btn primary'),save);
    copy.append(el('p','eyebrow','Seasonal pressing · '+e.ids.length+' songs'),el('h2','',e.name),actions);
    section.append(artBox,copy);
    target.after(section);
  }
  function libraryTools() {
    const details = el('details','s-library');
    const status = el('p','s-dim');
    status.setAttribute('role','status');
    const file = el('input');
    file.type = 'file';
    file.accept = '.json';
    file.hidden = true;
    const backup = button('Export library',()=>{
      load();
      const data = {mmm:1, saved:[...saved], pressings:library.now.pressings || {}};
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
      const a = el('a');
      a.href=url;
      a.download='MMM-library.json';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),15000);
    });
    file.onchange = async () => {
      try {
        if (!file.files[0] || file.files[0].size>200000) throw Error();
        const data = JSON.parse(await file.files[0].text());
        if (data.mmm!==1 || !Array.isArray(data.saved)) throw Error();
        const ids = texts(data.saved).filter(knownSave);
        const entries = Object.values(data.pressings||{}).filter(entry =>
          entry && typeof entry.name==='string' && /^(Winter|Spring|Summer|Autumn) \d{4} · [A-Za-z ]{1,24}$/.test(entry.name) &&
          Array.isArray(entry.ids) && entry.ids.length && entry.ids.length<=20 && entry.ids.every(song));
        editLibrary((m) => {
          m.saved = ids.reduce(adding, m.saved);
          for (const entry of entries) {
            m.editions = adding(m.editions, entry.name);
            m.pressings = {...m.pressings,[entry.name]:entry};
          }
        });
        refreshHearts();
        render();
        body.prepend(el('p','s-dim','Library merged on this device.'));
      } catch { status.textContent='Choose an MMM library export.'; }
    };
    details.append(el('summary','','Library & playback'),el('p','s-dim','Back up hearts and seasonal editions. Private dedications and history stay here.'),backup,button('Import library',()=>file.click()),file,status);
    const problems = window.MMMPlaybackHealth?.getEvents().filter(evt=>['player-error','stalled','load-failed','autoplay-blocked'].includes(evt.type))||[];
    details.append(el('p','s-dim','Playback problems this visit · '+problems.length));
    for (const issue of problems.slice(-5)) details.append(el('p','s-dim',new Date(issue.at).toLocaleTimeString()+' · '+issue.type+' · track '+(issue.index+1)));
    body.append(details);
  }
  function collection() {
    body.append(
      el('h2', '', 'Your collection'),
      el(
        'p',
        's-dim',
        shelf.isVolatile() || library.isVolatile()
          ? 'Storage unavailable. Changes last for this visit.'
          : 'Saved in this browser on this device.',
      ),
    );
    body.append(
      button(shelf.now.paper ? 'Use record colours' : 'Switch to warm paper', () => {
        const on = !shelf.now.paper;
        editShelf((m) => { m.paper = on; });
        paper();
        render();
      }),
    );
    libraryTools();
    for (const name of texts(library.now.editions).reverse()) {
      const item = library.now.pressings?.[name];
      if (!Array.isArray(item?.ids)) continue;
      const ids = item.ids.filter(song);
      if (!ids.length) continue;
      const line = el('div','s-row');
      line.append(platter(song(ids[0])),button(name,()=>{ incoming={...item,ids};open('Vinyl'); },'s-btn'));
      body.append(line);
    }
    const { position } = shelf.now;
    // The same recording can be on two mixes. Go back to the one it played in.
    const last = songs.find((t) => t.id === recent[0] && t.id === position?.id && t.m.slug === position.slug) || song(recent[0]);
    if (last) {
      const offset = position?.id === last.id ? Number(position.seconds) || 0 : 0;
      body.append(
        el('h3', '', 'Continue listening' + (offset ? ' · ' + clock(offset) : '')),
        row(last, () => {
          const { resume } = shelf.now;
          const queue = texts(shelf.now.resumeIds).map(song).filter(Boolean);
          const i = queue.findIndex(t => t.id === last.id);
          if (i >= 0 && resume) session(resume.title, queue, stations.find(s => s.name === resume.repeat), i, offset);
          else play(last.m, last.i, offset);
        }),
      );
    }
    window.MMMPressing.mountCollection(body, song, (entry) => {
      incoming = entry;
      open('Vinyl');
    });
    const kept = [...savedIdentities].reverse().filter(knownSave);
    body.append(el('h3', '', 'Saved · ' + kept.length));
    if (!kept.length)
      body.append(
        el('p', 's-dim', 'Tap a heart beside a song or mix to keep it here.'),
        link('Browse the archive', new URL('archive/', base)),
      );
    for (const id of kept) {
      const m = record(id);
      if (!m) {
        const track = savedTrack(id);
        if (track) body.append(row(track));
        else {
          const occurrence = trackOccurrence(id);
          const original = record(occurrence.slug);
          const item = el('div', 's-row');
          const label = link('No.' + original.number + ' · ' + original.title, original.url);
          label.append(el('small', '', 'Originally track ' + occurrence.row + ' · Recording unavailable'));
          item.append(art(original), label, heart(id, 'Unavailable saved recording from No.' + original.number));
          body.append(item);
        }
        continue;
      }
      const item = el('div', 's-row');
      item.append(art(m), link('No.' + m.number + ' · ' + m.title, m.url), heart(id, m.title));
      body.append(item);
    }
    if (recent.length) {
      if (recent.length > 1)
        body.append(el('h3', '', 'Listening history'), ...recent.slice(1).map((id) => row(song(id))));
      body.append(
        button('Clear history', () => {
          clearHistory();
          render();
        }),
      );
    }
  }
  function clearHistory() {
    editShelf((m) => {
      m.recent = [];
      for (const field of ['spins', 'position', 'resume', 'resumeIds', 'played']) delete m[field];
    });
    paintPlayed();
  }
  function paintPlayed(scope = document) {
    const played = texts(shelf.now.played);
    for (const card of scope.querySelectorAll('a.mix-card')) {
      const mark = card.querySelector('.s-heard');
      if (!records.some((m) => m.url === card.href && played.includes(m.slug))) mark?.remove();
      else if (!mark) card.append(el('span', 's-heard', 'Played'));
    }
  }
  function clock(s) {
    return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  }
  function platter(track) {
    const disc = el('span', 'lp-disc');
    disc.setAttribute('aria-hidden', 'true');
    if (track) disc.append(art(track.m));
    return disc;
  }
  function sync(tv) {
    updateBroadcast(tv);
    const id = tv.queue?.videoIds[tv.index];
    const now = tv.els?.mix?.closest?.('.tv__now');
    if (now) {
      const track = tv.queue?.slug?.startsWith('session-') && song(id);
      const deck = now.querySelector('.lp-deck');
      if (!track) deck?.remove();
      else if (deck?.dataset.id !== id) {
        const next = el('span', 'lp-deck');
        next.dataset.id = id;
        next.append(platter(track));
        if (deck) deck.replaceWith(next);
        else now.prepend(next);
      }
    }
    if (!id) {
      current = null;
      pending = null;
      return;
    }
    if (
      tv.queue?.slug?.startsWith('session-') &&
      song(id) &&
      tv.els.mix &&
      tv.els.mix.href !== song(id).url
    ) {
      tv.els.mix.href = song(id).url;
      tv.els.mix.textContent = tv.queue.title + ' · No.' + song(id).m.number;
    }
    if (
      !panel.open &&
      tv.ended &&
      ongoing &&
      tv.queue?.slug === ongoing.slug &&
      !tv.error &&
      !tv.failStreak
    ) {
      const { seed } = ongoing;
      ongoing = null;
      session(seed.name, sequence(seed, 0, tv.queue.videoIds.map(song).filter(Boolean)), seed);
      return;
    }
    if (tv.ended) {
      if (shelf.now.position?.id === id)
        editShelf((m) => { if (m.position?.id === id) delete m.position; });
      return;
    }
    if (!tv.playing || !song(id) || tv.yt?.getVideoData?.()?.video_id !== id) return;
    if (pending) {
      if (pending.id === id && pending.offset < tv.yt.getDuration() - 3) tv.yt.seekTo(pending.offset, true);
      pending = null;
    }
    // A mix is played when it starts itself, not when the radio borrows a song.
    const { slug, title, videoIds } = tv.queue;
    if ((id !== current || tv.queue !== started) && record(slug) && !texts(shelf.now.played).includes(slug)) {
      editShelf((m) => { m.played = adding(m.played, slug); });
      paintPlayed();
    }
    started = tv.queue;
    if (id !== current) {
      editShelf((m) => {
        m.spins = {...m.spins,[id]:(Number(m.spins?.[id]) || 0)+1};
        m.recent = [id, ...without(m.recent, id)].slice(0, 40);
      });
      current = id;
      lastWrite = 0;
    }
    if (recent[0] === id && Date.now() - lastWrite > 4000) {
      lastWrite = Date.now();
      const repeat = ongoing?.seed.name;
      const seconds = Math.floor(tv.yt.getCurrentTime() || 0);
      editShelf((m) => {
        // Another tab cleared the history, or has played something since.
        if (texts(m.recent)[0] !== id) return;
        if (slug.startsWith('session-')) {
          m.resume = { title, repeat };
          m.resumeIds = videoIds;
        } else {
          delete m.resume;
          delete m.resumeIds;
        }
        m.position = { id, seconds, slug };
      }, 'position');
    }
  }
  function init(scope, payload, api) {
    player = api;
    if (!panel.isConnected) {
      document.body.append(panel);
      for (const name of Object.keys(views)) tabs.append(button(name, () => open(name), 's-tab'));
    }
    const launch = document.querySelector('.s-launch');
    if (launch?.disabled) {
      launch.addEventListener('click', () => open('Collection'));
      launch.disabled = false;
    }
    readRecord();
    const m = record(payload?.slug);
    if (m) {
      takeHome(scope, m);
      discover(scope,m);
      window.MMMPressing.printSleeve();
      const actions = scope.querySelector('.mix-hero__body .button-row');
      if (actions && !actions.querySelector('[data-keep]')) actions.append(heart(m.slug, m.title));
      const tracks = cuts(m);
      for (const item of scope.querySelectorAll('[data-track-index]')) {
        const i = m.rows.indexOf(Number(item.dataset.trackIndex));
        if (i >= 0 && item.querySelector('[data-track-play]') && !item.querySelector('[data-keep]')) {
          item.classList.add('s-save-row');
          item.append(heart(tracks[i].keep, m.tracks[i].title));
        }
      }
    }
    const receiver = scope.querySelector('[data-receiver]');
    if (receiver) {
      radio(receiver);
      seasonalShelf(receiver);
    }
    document.dispatchEvent(new CustomEvent('mmm:page', {detail: {scope, payload}}));
    const home = scope.querySelector('.dig-links');
    if (home) home.prepend(button('Record crate', () => open('Crate'), 'dig-pick'));
    const index = scope.querySelector('.artist-index');
    if (index) {
      const actions = el('div', 's-actions');
      actions.append(
        button('Record crate', () => open('Crate')),
        button('The years', () => open('Years')),
      );
      index.before(actions);
      archivePicks(index);
    }
    paintPlayed(scope);
  }
  let cursor = 0;
  function crate() {
    const stand = el('section', 'crate');
    stand.tabIndex = 0;
    stand.setAttribute('aria-label', 'Record crate. Use left and right arrows to browse.');
    const stack = el('div', 'crate-stack'),
      caption = el('div', 'crate-caption'),
      controls = el('div', 's-actions');
    caption.setAttribute('aria-live', 'polite');
    let start,
      wheelAt = 0;
    const at = (delta) => records[(cursor + delta + records.length) % records.length];
    const flip = button('Turn over', () => {
      const back = stack.classList.toggle('flipped');
      flip.textContent = back ? 'Show cover' : 'Turn over';
      stack.querySelector('.crate-back').inert = !back;
      stack.querySelector('.crate-front').inert = back;
    });
    function move(delta) {
      cursor = (cursor + delta + records.length) % records.length;
      const m = at(0);
      stack.classList.remove('flipped');
      flip.textContent = 'Turn over';
      stack.replaceChildren();
      stand.style.setProperty('--crate-color', m.theme.accent);
      for (const n of [-2, 2, -1, 1]) {
        const side = button('', () => move(n), 'crate-side');
        side.setAttribute('aria-label', 'Browse ' + at(n).title);
        side.tabIndex = -1;
        side.style.setProperty('--n', n);
        side.style.setProperty('--d', Math.abs(n));
        side.append(art(at(n)));
        stack.append(side);
      }
      const sleeve = el('div', 'crate-sleeve'),
        front = button('', () => flip.click(), 'crate-front'),
        back = el('div', 'crate-back');
      front.setAttribute('aria-label', 'Turn over ' + m.title);
      front.append(art(m));
      back.inert = true;
      back.append(el('h3', '', 'No.' + m.number + ' · ' + m.title), el('p', '', m.excerpt));
      m.tracks.forEach((t, i) =>
        back.append(
          button(
            String(m.rows[i] + 1).padStart(2, '0') + '   ' + t.artist + ' — ' + t.title,
            () => play(m, i),
            'crate-cut',
          ),
        ),
      );
      sleeve.append(front, back);
      stack.append(sleeve);
      caption.replaceChildren(link('No.' + m.number + ' · ' + m.title, m.url), heart(m.slug, m.title));
    }
    const prev = button('←', () => move(-1)),
      next = button('→', () => move(1));
    prev.setAttribute('aria-label', 'Previous sleeve');
    next.setAttribute('aria-label', 'Next sleeve');
    controls.append(
      prev,
      flip,
      playButton('Play', () => play(at(0)), 's-btn primary'),
      next,
    );
    stand.addEventListener('keydown', (e) => {
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        move(e.key === 'ArrowRight' ? 1 : -1);
      }
    });
    stack.addEventListener(
      'wheel',
      (e) => {
        if (stack.classList.contains('flipped') || e.ctrlKey) return;
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(d) < 5) return;
        e.preventDefault();
        if (Date.now() - wheelAt > 300) {
          move(Math.sign(d));
          wheelAt = Date.now();
        }
      },
      { passive: false },
    );
    stack.addEventListener(
      'touchstart',
      (e) => {
        start = e.touches[0];
      },
      { passive: true },
    );
    stack.addEventListener('touchend', (e) => {
      if (!start) return;
      const dx = start.clientX - e.changedTouches[0].clientX;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(start.clientY - e.changedTouches[0].clientY))
        move(Math.sign(dx));
      start = null;
    });
    stand.append(stack, caption, controls);
    body.append(stand);
    move(0);
  }
  // Editorial starting points. A recording id survives reordering and a
  // missing recording drops out instead of quietly becoming another song.
  const stations = [
    {
      name: 'Rain on the window',
      description: 'Bare voices and close guitars give way to a swell of reverb, then settle into silence.',
      parts: [
        [
          '-8YrrkDvZ-8', // Atlas Sound – Te Amo
          'w3Le2cDwCRM', // Haim – Go Slow
          // Opening
          'LuQrLsTUcN0', // Bon Iver – Flume
          'lFIkik2I_Pc', // Elliott Smith – I Didn’t Understand
          'aEe9H6fa7uM', // Thurston Moore – Benediction
          'rqV9ilyiWK4', // Sun Kil Moon – Sunshine in Chicago
          '-2y3icYSbn4', // Azure Ray – Scattered Like Leaves
          'sccDKzcXHjk', // Lemolo – Open Air
          '7kZ0REBJ4ms', // Robin Pecknold – I’m Losing Myself (Feat. Ed Droste)
        ],
        [
          'YjDL3dcnCOw', // Grizzly Bear – Will Calls
          '87PsIwO7Qzg', // Chelan – On the Water
          // Lift
          'S5MpD6b-bkE', // Daughter – Love
          'G-Vg2YS-sFE', // The National – Exile Vilify
          'kPcUCimnzrQ', // Low – Especially Me
          'BMgyIR2qPEU', // Bon Iver – Calgary
          'NyQ9p5S9jBk', // Beach House – Myth
          'O_QBC_pDkeU', // Wolf Alice – Blush
          'nMEHJPuggHQ', // London Grammar – Hey Now
        ],
        [
          '5KFIr4SlRGg', // Blur – No Distance Left To Run
          'X4XB4fSj_UI', // Arcade Fire – Abraham’s Daughter
          // Landing
          'GOjnLjsdLn0', // Rachael Yamagata – Over And Over
          'v89cykp97jI', // Death Cab for Cutie – The Ice Is Getting Thinner
          'vEwNiX0KWhc', // The Antlers – Putting The Dog To Sleep
          'gq4vVLRxGKE', // Billy Bragg & Wilco – At My Window Sad And Lonely
          '4IRukn_YChM', // Angus & Julia Stone – What You Wanted
          'y97wXBSoTec', // Bright Eyes – It’s Cool, We Can Still Be Friends
        ],
      ],
    },
    {
      name: 'Sunday morning',
      description: 'An acoustic start, a little soul in the middle and a soft landing.',
      parts: [
        [
          'oiecx_qqRiI', // A.C. Newman – I’m Not Talking
          'LGAuYQ_vtFM', // Bowerbirds – In the Yard
          'bAkvb2Rhces', // Guster – Satellite
          // Opening
          '1PuP1nW9sew', // Sparrow House – When I Am Gone
          's8o7r9hx3Yw', // Great Lake Swimmers – Stealing Tomorrow
          'DzNiNvg0pIo', // Iron & Wine – Biting Your Tail
          'h26DuP-qW58', // Early Winters – Spanish Burn
          'XJaFAcyEbFw', // Laura Veirs – Saltbreakers
          'x8ccDb6n5Wg', // Ben Howard – Old Pine
        ],
        [
          'x0pSo58K5aY', // Cults – Go Outside
          'vSKIl-NeZeE', // Efterklang – Mirador
          'w8HRCacAQ-4', // Chairlift – Bruises
          'yoPoRuNTo9U', // Best Coast – The Only Place
          // Lift
          'P6EiH1pzY1U', // Michael Kiwanuka – Bones
          'ITYVXUvMtHI', // Françoise Hardy – Le Temps De L'amour
          'D1Jf7oAHutE', // Coeur de Pirate – Ensemble
          'zuzTHxOR4C0', // Paolo Nutini – New Shoes
          '805cOEz4-wE', // Jens Lekman – An Argument With Myself
          'fj1szD7KiJU', // Beirut – East Harlem
          'nFZP8zQ5kzk', // Aloe Blacc – I Need A Dollar
          'ub_m2iGf0xc', // Beirut – Santa Fe
        ],
        [
          'LfR1Ns6kB80', // Work Drugs – Catalina Wine Mixer
          'pq-8eYMjEVM', // I’m From Barcelona – The Painter
          'ILI1mXz_d38', // Badly Drawn Boy – This Electric
          // Landing
          'VkKxmnrRVHo', // Carole King – It’s Too Late Baby
          'MTuoTf2ms40', // Noah And The Whale – Second Lover
          'KDcgOpUp2nc', // Zaz – Eblouie Par La Nuit
          '7HHgedNNQco', // Fleet Foxes – Helplessness Blues
          'AMj6tCQ1MNc', // The Mountain Goats – High Hawk Season
          'nZSnYoX7vx0', // Beirut – Elephant Gun
        ],
      ],
    },
    {
      name: 'The long way home',
      description: 'Hazy guitars build to a bright rush of synths before the last stretch home.',
      parts: [
        [
          '-0M9EmnBbxw', // Bell X1 – Starlings Over Brighton Pier
          'Uq1-DPL7wpg', // Ha Ha Tonka – Colorful Kids
          // Opening
          'J3aExKOipoM', // Now, Now – Dead Oaks
          'koOx5j_ezyU', // Pure Bathing Culture – Dream the Dare
          'IcMFXuRJjIc', // Keep Shelly in Athens – Oostende
          'US4mwyujjFE', // Porcelain Raft – The Way Out
          'SOB7gYnKioc', // Young Galaxy – Sea Drug
          'VQyT6o8QYdw', // Dum Dum Girls – Lord Knows
          'dW_2eGw7dSM', // Local Natives – Heavy Feet
        ],
        [
          'HsD8-Sx2QKw', // My Morning Jacket – Circuital
          'Im8zYhFB0JA', // Churchill – Change
          // Lift
          '2XvoO9UgbTU', // Dum Dum Girls – Lost Boys and Girls Club
          'OJMgPhCVcWI', // Future Islands – Before the Bridge
          '4bD8lwY8gRs', // Young Galaxy – We Have Everything
          'p8lwAJJpyt4', // Death Cab For Cutie – You Are A Tourist
          'HiC9XNQSxFQ', // Twin Shadow – Five Seconds
          'PuzvORd7wiM', // M83 – Midnight City
          '2SYO6a6PaTs', // Stars – Hold On When You Get Love and Let Go When You Give It
          'tgCDFHuXQSY', // I Break Horses – Winter Beats
        ],
        [
          'pnyFcLSzs2o', // Pinback – Boo
          'qsZir4UBf74', // Say Lou Lou – Beloved
          // Landing
          'Rel8ZWkNNlM', // The Cure – Pictures Of You
          'Hk3tURx8a2Q', // Grizzly Bear – Sleeping Ute
          'NgjY95BlgR0', // Band of Horses – The Funeral
          'AWPm2ZaaZCM', // Stars – Celebration Guns
          'jbPLUrBzNFs', // Radical Face – Welcome Home
          'tjM55vjKc7M', // High Highs – A Real Hero (College & Electric Youth cover)
          'PDbPrOuXq2s', // Cat Power – Cherokee
        ],
      ],
    },
    {
      name: 'After midnight',
      description: 'Low voices, bass and a stretch of shadowy dance music, easing back into stillness.',
      parts: [
        [
          'zSsgjm55eKE', // Wax Tailor – Que Sera
          'osDyvfNQLrs', // Air – Seven Stars
          // Opening
          '9FOQGWceYg8', // The xx – Islands
          'JJS5ywEIsA4', // Rhye – The Fall
          'PVRbKHXwM58', // Frank Ocean – Wise Man
          'NfwfUF72BY4', // SLEEP ∞ OVER – Romantic-Streams
          'GSi3ihXbH84', // Seekae – Gnor
          '3NcrCY-ztLk', // Polica – Lay Your Cards Out
          'O0_ardwzTrA', // Toro y Moi – So Many Details
        ],
        [
          'jpNGDr0OQAs', // Aluna George – Disobey
          'x2LTpsXMQC8', // Beat Culture – Useless
          // Lift
          'XF-oJhzUW-4', // Empress Of – Realize You
          'LA0u23BaAtI', // Blood Orange – You’re Not Good Enough
          'Y4UckOGdZtI', // Jungle – The Heat
          'rpsLuLm6Nq0', // WhoMadeWho – Inside World
          'GphgEf9wbxM', // Jessie Ware – Night Light (Wild Beasts remix)
          'Xqw4wo8vdY8', // Purity Ring – Fineshrine
          'a0ul-BghOAs', // Phantogram – Black Out Days
          'PmRraoL9v7k', // Purity Ring – Lofticries
        ],
        [
          'bpA_5a0miWk', // Roxy Music – Avalon
          '4XgDLfx9R9s', // Earl Sweatshirt – Chum
          // Landing
          '96PKF11qUAs', // Weeknight – Devil
          'FJ7iQzxKtNk', // Emika – Drop The Other
          '3aNRCoOsWb8', // James Blake – Digital Lion
          '2fGZrflrUaA', // Thievery Corporation – The Time We Lost Our Way (featuring Loulou)
          'WgJJc0H0enU', // Active Child – Hanging On
          '7vDv20fxhck', // Kleerup – Until We Bleed (Feat. Lykke Li)
          'AhyS1e8eGJ0', // Black Marble – Pretender
        ],
      ],
    },
    {
      name: 'Windows down',
      description: 'Bright guitar hooks, a run of dance records and a sunlit ride out.',
      parts: [
        [
          // Opening
          'lrrb8O7uCw0', // Generationals – Greenleaf
          'gg-fF2bX6sE', // Vampire Weekend – Ottoman
          'wRC0P7y-ZFA', // Best Coast – Gone Again
          '_acBVglVBcY', // Haim – Falling
          '2ZT03zeuKHM', // Poolside – If We Make It
          '0Gqh4e1S6j0', // Toro y Moi – Still Sound
        ],
        [
          // Lift
          'dkHD4N-2Pd4', // Phoenix – Entertainment
          'OwxcQvB_vcQ', // The Strokes – Under Cover Of Darkness
          'Fot9VQGVxAk', // Grouplove – Tongue Tied
          'YNXybY2DtwM', // Two Door Cinema Club – Sleep Alone
          'JAiEFrjaDBI', // Maximo Park – In Another World (You’d Have Found Yourself By Now)
          'pjtJ4-TMyU0', // Wavves – Horse Shoes
          '9U-Ul5qnLeQ', // Passion Pit – The Reeling
          'ArfRdgi8BlE', // Friendly Fires – Live Those Days Tonight
          'j-c0bgLpI3Y', // Ben Folds Five – Do It Anyway
        ],
        [
          // Landing
          'XYDg27tqXkI', // Chromeo – Over Your Shoulder
          'qbM2fasRlFg', // Holy Ghost! – Some Children
          '7d_HD89ZlJE', // AlunaGeorge – Attracting Flies
          'l35GTSbKMpY', // Goldroom – Embrace
          '42oDKa--qS4', // Starfucker – Born
          '4NsUuTJ-5kQ', // Hot Chip – Flutes
          'eDugt2pFiuk', // Florence & The Machine – Rabbit Heart (Raise It Up)
        ],
      ],
    },
    {
      name: 'Something familiar',
      description: 'Covers first, then the remixes, with a few stripped-back surprises at the end.',
      parts: [
        [
          // Opening
          'NSec3LfUWxE', // Adele – Lovesong (originally by The Cure)
          'tjM55vjKc7M', // High Highs – A Real Hero (College & Electric Youth cover)
          'yY-PLRV898Q', // AlunaGeorge – Thinkin Bout You (Frank Ocean cover)
          'cwMXIM01Wzc', // The Kite String Tangle – Tennis Court (Lorde cover)
          'eFKYHVfD2Zw', // Mr. Little Jeans – The Suburbs (Arcade Fire cover)
          'tfXet2j8Ycs', // Owl Eyes – Pumped Up Kicks (Foster the People cover)
          '2KCWHdmC3rA', // This Is Ivy League – Crown Of Love (originally by The Arcade Fire)
          'SUy-hTG5oR4', // Atlas Genius – Islands (The xx cover)
        ],
        [
          // Lift
          'mnknOA0rj0w', // Cansei de Ser Sexy – Knife (Grizzly Bear cover)
          '3jtZESePb1c', // Solid Gold – Danger Zone (Kenny Loggins cover)
          'uK4ysfwpC4U', // Kate Nash – I’m Not Gonna Teach Your Boyfriend How to Dance (originally by The Black Kids)
          'Q_mNXNgWUN8', // Vampire Weekend – Cape Cod Kwassa Kwassa (The Teenagers Remix)
          '1e_Bkceye2I', // Luísa Maita – Lero-Lero (DJ Tudo Remix)
          'CNoY4zZtyng', // Two Door Cinema Club – What You Know (Young Empires Remix)
          'eMGvfjRMz-8', // Oh Land – Love You Better (John Dillinger remix)
          'GphgEf9wbxM', // Jessie Ware – Night Light (Wild Beasts remix)
          'FQyDhYcl5Xs', // Sick Sad World – Alone All the Time (Leisure mix unconfirmed)
          'THUk6dVwbyE', // The Rescues – Teenage Dream (originally by Katy Perry)
        ],
        [
          // Landing
          'lfOG4_wnSFw', // Sarah Winters – Dynamite (Taio Cruz cover)
          'HPosP22GO_8', // Bat for Lashes – Strangelove (Depeche Mode cover)
          'udanmqs1sko', // The New Standards – Such Great Heights (The Postal Service cover)
          'g5wFpXhOgHI', // Adele – Promise This (Cheryl Cole cover)
          'SzAof7HjaxU', // Cee Lo Green – No One’s Gonna Love You (Band of Horses cover)
          '86vozqlnmn8', // LP – Halo (Beyoncé cover)
          '4Cy_fWmjt0c', // Florence & The Machine – Halo (Beyonce cover)
          'ChSk6wPKG54', // Jordan Corey – Let Your Love Walk In (Paloma Faith cover)
          '-fs2ClGpWnc', // Bastille – (I Just) Died In Your Arms Tonight (Cutting Crew cover)
        ],
      ],
    },
    {
      name: 'Somewhere else',
      description: 'Found sounds and crooked rhythms give way to a more spacious last act.',
      parts: [
        [
          // Opening
          'S24ygyjYQG4', // The Books – Tokyo
          'kjAR7jE0AU0', // Javelin – Soda Popinski
          'u-N2tpc5-YY', // Dirty Projectors – There’s A Fire
          'F0SWAXMT2g4', // Panda Bear – Last Night At The Jetty
          '8Ffe8rkza5o', // Braids – Hossak
          'ePgcgOipJPQ', // Múm – Don’t Be Afraid, You Have Just Got Your Eyes Closed
          'NVNojSa13wY', // Hundred Waters – Me & Anodyne
        ],
        [
          // Lift
          'aV0Ky0ijGNc', // Gold Panda – We Work Nights
          '4-DBQCuBpOk', // Caribou – Jamelia
          'HCRlLEoG9rI', // tUnE-yArDs – Bizness
          'DRFlyfcbcFM', // Animal Collective – My Girls
          '0I0VqslEDCQ', // Holy Fuck – Latin America
          '2R7k1_kOqvk', // Gang Gang Dance – Mindkilla
          'Yp_LJfb0wys', // Sandra Kolstad – The Devil
          'sZ5nEuG-CRc', // Mogwai – Remurdered
        ],
        [
          // Landing
          'VRhuJmHfvdY', // Korallreven – Sa Sa Samoa (For Real For Sure For You Version)
          'dJ660xg1g4s', // Dirty Three – Rising Below
          'QZph_KlN4os', // Sebastien Tellier – La Ritournelle (Mr. Dan’s Mix)
          'MMrUdWCNSB8', // Dean Blunt – Track 2 (feat. Inga Copeland)
          '29myVShkIHA', // Rökkurró – Sólin mun skína
          'GSi3ihXbH84', // Seekae – Gnor
        ],
      ],
    },
  ].map((station) => ({ ...station, ids: station.parts.flat() }));
  let ongoing = null,
    serial = 0;
  const artistKey = (t) => t.artist.trim().toLowerCase();
  const songKey = (t) => t.title.split(' (')[0].trim().toLowerCase();
  // Keep each part in its hand-picked running order. Compare several cuts
  // to fit whole songs, without sacrificing either end of the set.
  function sequence(seed, minutes, avoid = []) {
    const target = minutes * 60;
    const parts = seed.parts.map((ids) => ids.map(song).filter(Boolean));
    const previous = song(recent[0]);
    const heard = new Set(recent.slice(0, 12));
    const lastSet = new Set(avoid.map((t) => t.id));
    let best = [],
      bestCost = Infinity;
    for (let trial = 0; trial < 48; trial++) {
      const artists = new Set(),
        titles = new Set();
      const chosen = parts.map(() => []);
      const seconds = [0, 0, 0];
      let total = 0;
      const choices = parts.map((part) =>
        part
          .map((t) => ({
            t,
            priority: Math.random() + (heard.has(t.id) ? 1 : 0) + (lastSet.has(t.id) ? 0.38 : 0),
          }))
          .sort((a, b) => b.priority - a.priority),
      );
      while (choices.some((part) => part.length)) {
        // Give the lift slightly more room than the opening and landing.
        const weights = [0.3, 0.4, 0.3];
        const part = choices.reduce(
          (winner, rows, i) =>
            rows.length && (winner < 0 || seconds[i] / weights[i] < seconds[winner] / weights[winner])
              ? i
              : winner,
          -1,
        );
        const { t } = choices[part].pop();
        if (artists.has(artistKey(t)) || titles.has(songKey(t))) continue;
        if (target && total + t.seconds / 2 > target && chosen.every((a) => a.length)) continue;
        artists.add(artistKey(t));
        titles.add(songKey(t));
        chosen[part].push(t);
        total += t.seconds;
        seconds[part] += t.seconds;
      }
      const set = chosen.flatMap((part, i) => part.sort((a, b) => parts[i].indexOf(a) - parts[i].indexOf(b)));
      if (!set.length) continue;
      // Vary the opening even when every song in the pool will be heard.
      const openers = chosen[0].filter((t) => !previous || artistKey(t) !== artistKey(previous));
      if (openers.length) {
        const fresh = openers.filter((t) => !heard.has(t.id) && !lastSet.has(t.id));
        const options = fresh.length ? fresh : openers;
        const opener = options[Math.floor(Math.random() * options.length)];
        set.splice(set.indexOf(opener), 1);
        set.unshift(opener);
      }
      const cost =
        (target ? Math.abs(total - target) : 0) +
        set.reduce(
          (sum, t, i) =>
            sum +
            (heard.has(t.id) ? (i < 3 ? 160 : 34) : 0) +
            (lastSet.has(t.id) ? 18 : 0) +
            (i > 0 && t.m.slug === set[i - 1].m.slug ? 14 : 0),
          0,
        );
      if (cost < bestCost) {
        best = set;
        bestCost = cost;
      }
    }
    return best;
  }
  function session(title, items, repeat = null, start = 0, offset = 0) {
    if (!items.length) return;
    const m = items[0].m;
    const slug = 'session-' + ++serial;
    ongoing = repeat ? { slug, seed: repeat } : null;
    play({
      slug,
      title,
      cover: m.cover,
      theme: m.theme,
      url: items[0].url,
      tracks: items.map((t) => ({ title: t.title, artist: t.artist + ' · No.' + t.m.number })),
      labels: items.map((t) => t.title),
      videoIds: items.map((t) => t.id),
      keepIds: items.map((t) => t.keep),
      durations: items.map((t) => t.seconds),
    }, start, offset);
  }
  // A station has three hand-sequenced pools. Rotate the featured program
  // with the listener's local clock, never interrupt a set already playing.
  const seasons = [
    ['Winter', 'Frosted glass', '#adcce8', [0, 1, 2, 3]],
    ['Spring', 'Sea glass', '#9ed5bb', [1, 6, 0, 2]],
    ['Summer', 'Honey', '#f1c16e', [4, 6, 5, 3]],
    ['Autumn', 'Burnt amber', '#e08c63', [1, 0, 2, 3]],
  ];
  function program(date) {
    const season = seasons[Math.floor(((date.getMonth() + 1) % 12) / 3)];
    const hour = date.getHours();
    const slot = hour < 6 || hour >= 22 ? 3 : hour < 12 ? 0 : hour < 17 ? 1 : 2;
    return { season, slot: ['morning', 'afternoon', 'evening', 'night'][slot], seed: stations[season[3][slot]] };
  }
  const stationColors = ['#96bfca','#f1c17d','#da926d','#b3a2de','#f5ac83','#d29cac','#8bc4aa'];
  let lastBroadcast = null;
  function updateBroadcast(tv) {
    if (!lastBroadcast?.node.isConnected) return;
    const {node} = lastBroadcast;
    const queue = tv?.queue;
    const track = song(queue?.videoIds[tv.index]);
    const next = song(queue?.videoIds[tv.index + 1]);
    const signature = [queue?.slug, track?.id, tv?.playing, tv?.ended].join('/');
    if (lastBroadcast.signature === signature) return;
    lastBroadcast.signature = signature;
    node.hidden = !track || tv.ended;
    if (!node.hidden) {
      node.replaceChildren(art(track.m), el('div'));
      node.lastChild.append(el('small', '', tv.playing ? 'Now playing' : 'Selected'),
        link(track.artist + ' — ' + track.title, track.url));
      if (next) node.lastChild.append(el('small', '', 'Next · ' + next.artist + ' — ' + next.title));
    }
  }
  function radio(host = body) {
    const full = host !== body;
    const {seed, season, slot} = program(new Date());
    const period = season[0]+' '+slot;
    let station = (shelf.now.period === period && stations.find(s => s.name === shelf.now.station)) || seed;
    let length = [30,40,60,90,0].includes(shelf.now.minutes) ? shelf.now.minutes : 40;
    let set = [];
    const deck = el('div','receiver');
    const lineup = el('section','air-list');
    const live = el('div','air-live');
    live.setAttribute('aria-live','polite');
    if (full) {
      host.replaceChildren(deck, lineup);
      lastBroadcast = { node: live };
      updateBroadcast(player.tv);
    } else {
      const head = el('div','air-head');
      head.append(el('h2','','MMM Radio'), link('Full tuner', new URL('radio/',base)));
      host.append(head, deck, lineup);
    }
    const seasonal = button('Reset to ' + period.toLowerCase(), () => tune(seed), 'air-season');
    const dial = el('div','air-dial');
    const scale = el('div','air-scale');
    const frequency = el('input','air-frequency');
    frequency.type = 'range';
    frequency.min = 1;
    frequency.max = stations.length;
    frequency.setAttribute('aria-label','Tune station');
    frequency.oninput = () => tune(stations[Number(frequency.value)-1]);
    const mood = el('fieldset','air-mood');
    const names = el('div','air-presets');
    mood.append(el('legend','','Choose by mood'),names);
    const choices = stations.map((s,i) => {
      scale.append(el('span','',String(i+1).padStart(2,'0')));
      const preset = button(s.name, () => tune(s), 'air-preset');
      preset.style.setProperty('--light', stationColors[i]);
      names.append(preset);
      return preset;
    });
    const stationTitle = el('h2');
    const note = el('p','s-dim');
    const numbers = el('p','air-index');
    const label = el('div','air-title');
    const visual = el('div','air-stack');
    const info = el('div');
    info.append(numbers,stationTitle);
    label.append(visual, info);
    dial.append(label,scale,frequency);
    const durations = el('div','air-times');
    const times = [30,40,60,90,0];
    for (const n of times) {
      const choice = button(n ? n+' min' : 'Nonstop', () => {
        if (length === n) return;
        length = n;
        editShelf((m) => { m.minutes = n; });
        update();
      },'air-time');
      durations.append(choice);
    }
    const actions = el('div','s-actions');
    const start = playButton('Play set', () => playFrom(0), 's-btn primary');
    actions.append(start, button('New set', update, 'air-new'));
    function tune(next) {
      if (next === station) return;
      station = next;
      editShelf((m) => {
        m.station = next.name;
        m.period = period;
      });
      update();
    }
    function playFrom(i) {
      session(station.name, set.slice(i), length ? null : station);
    }
    function update() {
      const index = stations.indexOf(station);
      deck.style.setProperty('--air',stationColors[index]);
      frequency.value = index+1;
      frequency.setAttribute('aria-valuetext',station.name);
      stations.forEach((s,i) => {
        choices[i].setAttribute('aria-pressed', String(station===s));
      });
      times.forEach((n,i) => durations.children[i].setAttribute('aria-pressed', String(length===n)));
      set = sequence(station,length,set);
      start.disabled = !set.length;
      numbers.textContent = 'Channel 0'+(index+1)+'   /   '+station.ids.filter(song).length+' cuts';
      seasonal.hidden = station === seed;
      stationTitle.textContent = station.name;
      note.textContent = station.description;
      visual.replaceChildren(...(set.length ? [platter(set[0]),art(set[0].m)] : []));
      const minutes = Math.round(set.reduce((sum,t)=>sum+t.seconds,0)/60);
      const heading = el('h3','air-header',set.length+' songs, '+(length ? minutes+' min' : 'Nonstop'));
      heading.setAttribute('aria-live','polite');
      lineup.replaceChildren(heading,...set.map((t,i)=>row(t,()=>playFrom(i))));
    }
    deck.append(dial,mood,note,durations,actions,live,seasonal);
    update();
  }
  // A record is a name and up to 20 public catalog ids. Never share browser history.
  let incoming = null;
  function sharedRecord(hash) {
    return window.MMMPressing.readRecord(hash, song);
  }
  function readRecord() {
    const shared = sharedRecord(location.hash);
    if (!shared) return;
    incoming = shared;
    open('Vinyl');
  }
  const recordIds = (m) => texts(m.record || m.tape);
  function personalRecord() {
    const { name, dedication, color } = library.now;
    const draft = incoming || { ids: recordIds(library.now).filter(song), name: String(name || ''), dedication, color };
    const tracks = draft.ids.map(song);
    function commit(field) {
      const value = draft[field];
      editLibrary((m) => { m[field] = value; }, field);
    }
    // Songs move, come and go by id: another tab may have changed the list.
    function change(fn) {
      editLibrary((m) => {
        const ids = recordIds(m);
        fn(ids);
        m.record = ids;
        delete m.tape;
      });
      render();
    }
    const cover = el('div', 'pressing');
    const jacket = el('div', 'pressing-art');
    const albums = [...new Set(tracks.map((t) => t.m))].slice(0, 4);
    for (const m of albums) jacket.append(art(m));
    const disc = platter(tracks[0]);
    const label = el('strong', '', draft.name || 'For you');
    const caption = el('div', 'pressing-title');
    caption.append(label, el('small', '', 'MMM / ' + tracks.length + (tracks.length === 1 ? ' TRACK' : ' TRACKS')));
    jacket.append(caption);
    cover.append(disc, jacket);
    body.append(cover);
    if (!incoming) {
      const field = el('input', 's-name');
      field.maxLength = 52;
      field.placeholder = 'Name this record';
      field.value = draft.name;
      field.setAttribute('aria-label', 'Record name');
      field.oninput = () => {
        draft.name = field.value;
        label.textContent = draft.name || 'For you';
        commit('name');
      };
      body.append(field);
    } else if (draft.missing) body.append(el('p', 's-dim', 'Some recordings are no longer available.'));
    if (tracks.length) {
      const seconds = tracks.reduce((sum, t) => sum + t.seconds, 0);
      body.append(
        el(
          'p',
          's-dim s-record-duration',
          clock(seconds) +
            ' · ' +
            (new Set(tracks.map((t) => t.m.slug)).size === 1
              ? '1 source mix'
              : new Set(tracks.map((t) => t.m.slug)).size + ' source mixes'),
        ),
      );
    }
    const actions = el('div', 's-actions');
    const start = playButton('Play record', () => session(draft.name || 'For you', tracks), 's-btn primary');
    start.disabled = !tracks.length;
    actions.append(start);
    body.append(actions);
    window.MMMPressing.mount({body, cover, draft, incoming, base, actions, commit});
    if (incoming)
      actions.append(
        button('My record', () => {
          incoming = null;
          render();
        }),
      );
    tracks.forEach((t, i) => {
      const item = row(t, () => session(draft.name || 'For you', tracks.slice(i)));
      if (!incoming) {
        item.querySelector('.s-heart').remove();
        const up = button(
          '↑',
          () =>
            change((ids) => {
              const from = ids.indexOf(t.id);
              if (from < 0) return;
              ids.splice(from, 1);
              const above = ids.indexOf(tracks[i - 1].id);
              ids.splice(above < 0 ? from : above, 0, t.id);
            }),
          's-play',
        );
        up.disabled = !i;
        up.setAttribute('aria-label', 'Move up ' + t.title);
        const remove = button('×', () => change((ids) => {
          if (ids.includes(t.id)) ids.splice(ids.indexOf(t.id), 1);
        }), 's-play');
        remove.setAttribute('aria-label', 'Remove ' + t.title);
        item.append(up, remove);
      }
      body.append(item);
    });
    if (incoming) return;
    body.append(el('h3', '', 'Add saved songs · ' + tracks.length + '/20'));
    const savedSongs = [...savedIdentities].map(savedTrack).filter(Boolean);
    if (!savedSongs.length)
      body.append(el('p', 's-dim', 'Save songs with the heart on any tracklist, then add them here.'));
    const offered = new Set(draft.ids);
    for (const track of savedSongs) {
      const id = track.id;
      if (offered.has(id)) continue;
      offered.add(id);
      const item = row(track),
        add = button('+', () => change((ids) => {
          if (!ids.includes(id) && ids.filter(song).length < 20) ids.push(id);
        }), 's-play');
      add.setAttribute('aria-label', 'Add ' + track.title);
      add.disabled = tracks.length >= 20;
      item.querySelector('.s-heart').replaceWith(add);
      body.append(item);
    }
  }
  const dateOf = (m) => new Date(m.date.slice(0, 10) + 'T12:00:00');
  const dated = (m) =>
    dateOf(m).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const yearOf = (m) => m.date.slice(0, 4);
  function issue(m) {
    const line = el('div', 's-row'),
      title = link('No.' + m.number + ' · ' + m.title, m.url);
    title.append(el('small', '', dated(m)));
    line.append(art(m), title, heart(m.slug, m.title));
    return line;
  }
  function years() {
    const now = new Date();
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const distance = (m) => {
      const day = dateOf(m);
      const delta = Math.abs(
        Date.UTC(2000, monday.getMonth(), monday.getDate()) - Date.UTC(2000, day.getMonth(), day.getDate()),
      );
      return Math.min(delta, 366 * 86400000 - delta);
    };
    const past = records
      .filter((m) => dateOf(m).getFullYear() < now.getFullYear())
      .sort((a, b) => distance(a) - distance(b));
    body.append(el('h2', '', 'The years'));
    if (past.length) body.append(el('h3', '', 'Around this Monday'), issue(past[0]));
    const dates = [...new Set(records.map(yearOf))].sort();
    const filters = el('div', 's-actions'),
      list = el('div');
    const show = (year) => {
      for (const tab of filters.children) tab.setAttribute('aria-pressed', String(year === tab.textContent));
      const group = records.filter((m) => yearOf(m) === year).reverse();
      list.replaceChildren(...group.map(issue));
    };
    body.append(el('h3', '', 'Browse by year'), filters, list);
    for (const year of dates) filters.append(button(year, () => show(year)));
    show(yearOf(past[0] || records[0]));
    if (dates.includes('2013') && !dates.includes('2014')) {
      body.append(
        el('h3', '', 'The quiet years'),
        el(
          'p',
          's-dim',
          'The last mix of 2013 arrived on a Tuesday. The About page has the story of the break.',
        ),
        link('Read the story', new URL('about/', base)),
      );
    }
    const pairs = [];
    const seen = new Set();
    for (const t of songs) {
      const artist = t.artist.toLowerCase();
      if (!artist || seen.has(artist) || artist === 'unknown artist') continue;
      const before = songs.find(
        (other) => other.artist.toLowerCase() === artist && yearOf(other.m) < yearOf(t.m),
      );
      if (before) {
        pairs.push([before, t]);
        seen.add(artist);
      }
    }
    if (pairs.length) {
      let pos = (monday.getMonth() * 31 + monday.getDate()) % pairs.length;
      const pair = el('div');
      const update = () => pair.replaceChildren(...pairs[pos].map((t) => row(t)));
      body.append(
        el('h3', '', 'One artist, two years'),
        pair,
        button('Another pair', () => {
          pos = (pos + 1) % pairs.length;
          update();
        }),
      );
      update();
    }
  }

  // Generate locally from the published sleeve. Keep its original credit attached.
  async function download(m, portrait, credit, status) {
    try {
      const image = new Image();
      image.src = m.cover;
      await Promise.all([image.decode(), document.fonts.ready]);
      const canvas = document.createElement('canvas');
      const w = (canvas.width = 1080),
        h = (canvas.height = portrait ? 2340 : 1350);
      const ctx = canvas.getContext('2d');
      const top = portrait ? 740 : 172;
      ctx.fillStyle = m.theme.bg;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.filter = 'blur(108px)';
      ctx.drawImage(image, -180, -80, w + 360, h + 160);
      ctx.restore();
      ctx.fillStyle = m.theme.bg;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.fillStyle = m.theme.text;
      ctx.font = '500 30px Inter, sans-serif';
      ctx.fillText('M O N D A Y   M U S I C   M I X', 72, top - 58);
      ctx.textAlign = 'right';
      ctx.fillText('No.' + m.number, w - 72, top - 58);
      ctx.textAlign = 'left';
      const ratio = Math.min(936 / image.width, 936 / image.height);
      const iw = image.width * ratio,
        ih = image.height * ratio;
      ctx.drawImage(image, (w - iw) / 2, top + (936 - ih) / 2, iw, ih);
      ctx.font = 'italic 70px Fraunces, Georgia, serif';
      ctx.fillText(m.title, 72, top + 1021, 936);
      ctx.font = '400 24px Inter, sans-serif';
      ctx.fillText(dated(m) + '   /   ' + new URL(base).host + base.pathname, 72, top + 1079, 936);
      if (credit) ctx.fillText(credit, 72, top + 1121, 936);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve));
      const a = el('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'MMM-' + m.number + (portrait ? '-wallpaper' : '-card') + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      status.textContent = 'Your image is ready.';
    } catch {
      status.textContent = 'Could not load the sleeve. Try again when connected.';
    }
  }
  function returningPair(m, catalog) {
    const current = catalog.filter((t) => t.m.slug === m.slug);
    for (const t of current) {
      const guest = t.title.match(/\(feat\. ([^)]+)\)/i)?.[1];
      if (!guest) continue;
      const earlier = catalog.find((a) => a.m.date < m.date && a.id !== t.id &&
        a.artist.toLowerCase() === guest.toLowerCase());
      if (earlier) return [earlier, t];
    }
    return [];
  }
  async function poster(m, status, track = null) {
    const canvas = el('canvas');
    canvas.width = 1600;
    canvas.height = 2240;
    const ctx = canvas.getContext('2d');
    try {
      const image = new Image();
      image.src = m.cover;
      await Promise.all([image.decode(),document.fonts.ready]);
      const text = (value,x,y,size,style='500',font='Inter, sans-serif',width=1440) => {
        ctx.font = style+' '+size+'px '+font;
        ctx.fillText(value,x,y,width);
      };
      const serif = 'Fraunces, Georgia, serif';
      ctx.fillStyle = '#f4eedf';
      ctx.fillRect(0,0,1600,2240);
      ctx.fillStyle = '#191919';
      text('M O N D A Y   M U S I C   M I X',80,116,36);
      ctx.textAlign='right';
      text('No. '+m.number,1520,116,48,'italic',serif);
      ctx.textAlign='left';
      const size = Math.min(image.naturalWidth,image.naturalHeight);
      ctx.drawImage(image,(image.width-size)/2,(image.height-size)/2,size,size,80,180,1440,1440);
      text(track ? track.title : m.title,80,1786,135,'italic',serif);
      if (track) {
        text(track.artist,80,1918,81,'400',serif);
        text(m.title+'    /    '+dated(m),80,2020,40);
      } else {
        const names = [...new Set(m.tracks.map(t=>t.artist))];
        const per = Math.ceil(names.length/3);
        for (let i=0;i<3;i++) text(names.slice(i*per,(i+1)*per).join('   ·   '),80,1874+65*i,46,'400',serif);
      }
      ctx.fillRect(80,2066,1440,2);
      text(track ? 'TRACK '+String(track.m.rows[track.i]+1).padStart(2,'0') : dated(m).toUpperCase(),80,2162,36);
      ctx.textAlign = 'right';
      text(document.querySelector('link[rel=canonical]') ? base.host+base.pathname : 'Monday Music Mix',1520,2162,36);
      const blob = await new Promise(resolve=>canvas.toBlob(resolve));
      const a = el('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'MMM-'+m.number+'-'+(track ? 'track-'+(track.i+1) : 'poster')+'.png';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),15000);
      status.textContent = 'Artwork ready.';
    } catch {status.textContent = 'The artwork couldn’t load. Try again when online.';}
  }

  function sendCut(scope,m,holder,status) {
    const box = el('div','cut-select');
    box.hidden = true;
    const select = el('select','s-name');
    select.setAttribute('aria-label','Song to share');
    const tracks = cuts(m);
    tracks.forEach(t => select.append(new Option(t.artist+' — '+t.title,t.id)));
    const pick = () => tracks[select.selectedIndex];
    box.append(select,button('Copy song link',async()=>{
      const url = pick().url;
      try {
        await navigator.clipboard.writeText(url);
        status.textContent='Song link copied.';
      } catch { status.replaceChildren(link('Open song link',url)); }
    }),button('Download song card',()=>poster(m,status,pick())));
    holder.after(box);
    const show = button('Share a song',()=>{
      box.hidden = !box.hidden;
      show.setAttribute('aria-expanded',String(!box.hidden));
      if (!box.hidden) {
        const state = window.MMMDeck?.getState();
        if (state?.slug === m.slug && tracks[state.index]) select.selectedIndex=state.index;
        select.focus();
      }
    },'btn btn--secondary');
    show.setAttribute('aria-expanded','false');
    holder.append(button('Download poster',()=>poster(m,status),'btn btn--secondary'),show);
    if (!scope.querySelector('.mix-comeback')) return;
    const end = el('section','last-groove');
    const copy = el('div');
    copy.append(el('p','eyebrow','After the last song'),el('h2','','Keep this Monday'));
    const actions = el('div','s-actions');
    actions.append(heart(m.slug,m.title),button('Send a song',()=>{
      if(box.hidden) show.click();
      select.scrollIntoView({block:'center'});
      select.focus();
    }),link('Follow new issues',new URL('about/#follow',base)));
    end.append(copy,actions);
    scope.append(end);
  }
  function takeHome(scope, m) {
    const holder = scope.querySelector('[data-take-home] .button-row');
    if (!holder) return;
    const credit = scope.querySelector('.mix-notes__credit')?.textContent;
    const status = scope.querySelector('[data-copy-status]');
    for (const [caption, portrait] of [
      ['Share card', false],
      ['Phone wallpaper', true],
    ]) {
      holder.append(button(caption, () => download(m, portrait, credit, status), 'btn btn--secondary'));
    }
    sendCut(scope,m,holder,status);
    // A short path to an older issue with an artist in common.
    const artists = new Set(m.tracks.map((t) => t.artist.toLowerCase()));
    const older = songs.find((t) => t.artist && t.m.date < m.date && artists.has(t.artist.toLowerCase()));
    const more = scope.querySelector('.mix-more');
    if (more && scope.querySelector('.mix-comeback')) {
      const pair = returningPair(m, songs);
      if (pair.length) {
        const feature = el('section', 's-previous');
        feature.append(
          el('h2', 'eyebrow', 'Then & now'),
          el('p', '', 'From the archive to a guest spot on this mix. Two songs with ' + pair[0].artist + '.'),
          ...pair.map((t) => row(t)),
          playButton('Play both', () => session('Then & now', pair), 'btn btn--secondary'),
        );
        more.before(feature);
        return;
      }
    }
    if (more && older) {
      const note = el('div', 's-previous');
      note.append(
        el('p', 'eyebrow', 'Previously on Monday'),
        link(older.artist + ' — ' + older.title + ' · No.' + older.m.number, older.url),
      );
      more.before(note);
    }
  }
  // Another tab changed something. Never redraw the panel under a control in
  // use: wait until the focus has left it and a press on the way has landed.
  let pressing = 0;
  const drawn = () => JSON.stringify([library.now, recent]);
  function redraw() {
    const mine = view === 'Collection' || (view === 'Vinyl' && !incoming);
    if (behind && !pressing && panel.open && mine && !body.contains(document.activeElement)) render();
  }
  function catchUp() {
    const before = drawn();
    load();
    paper();
    refreshHearts();
    paintPlayed();
    paintEdition();
    behind ||= before !== drawn();
    redraw();
  }
  for (const type of ['focusout', 'pointerdown'])
    body.addEventListener(type, () => {
      clearTimeout(pressing);
      pressing = setTimeout(() => {
        pressing = 0;
        redraw();
      }, 400);
    });
  window.addEventListener('storage', (e) => {
    if (e.key === null) for (const store of [shelf, library]) store.forget();
    if (e.key === null || e.key === shelf.name || e.key === library.name) catchUp();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) catchUp();
  });
  window.addEventListener('hashchange', readRecord);
  window.MMMShelf = { init, sync, heart, queueHeart };
})();
