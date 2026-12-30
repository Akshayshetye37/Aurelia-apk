(function () {
  "use strict";

/* Offline QR encoder: QRCode for JavaScript, Copyright (c) 2009 Kazuhiko Arase; MIT License. */
(function(global){
  var modules = Object.create(null), cache = Object.create(null);
  function requireModule(id) {
    if (cache[id]) return cache[id].exports;
    if (!modules[id]) throw new Error("Missing QR module: " + id);
    var module = { exports: {} }; cache[id] = module;
    modules[id](module, module.exports, requireModule);
    return module.exports;
  }
modules['./QRMode'] = function(module, exports, require) {
module.exports = {
    MODE_NUMBER :       1 << 0,
    MODE_ALPHA_NUM :    1 << 1,
    MODE_8BIT_BYTE :    1 << 2,
    MODE_KANJI :        1 << 3
};

};
modules['./QRErrorCorrectLevel'] = function(module, exports, require) {
module.exports = {
	L : 1,
	M : 0,
	Q : 3,
	H : 2
};


};
modules['./QRMaskPattern'] = function(module, exports, require) {
module.exports = {
	PATTERN000 : 0,
	PATTERN001 : 1,
	PATTERN010 : 2,
	PATTERN011 : 3,
	PATTERN100 : 4,
	PATTERN101 : 5,
	PATTERN110 : 6,
	PATTERN111 : 7
};

};
modules['./QRBitBuffer'] = function(module, exports, require) {
function QRBitBuffer() {
	this.buffer = [];
	this.length = 0;
}

QRBitBuffer.prototype = {

	get : function(index) {
		var bufIndex = Math.floor(index / 8);
		return ( (this.buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
	},
	
	put : function(num, length) {
		for (var i = 0; i < length; i++) {
			this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
		}
	},
	
	getLengthInBits : function() {
		return this.length;
	},
	
	putBit : function(bit) {
	
		var bufIndex = Math.floor(this.length / 8);
		if (this.buffer.length <= bufIndex) {
			this.buffer.push(0);
		}
	
		if (bit) {
			this.buffer[bufIndex] |= (0x80 >>> (this.length % 8) );
		}
	
		this.length++;
	}
};

module.exports = QRBitBuffer;

};
modules['./QRMath'] = function(module, exports, require) {
var QRMath = {

	glog : function(n) {
	
		if (n < 1) {
			throw new Error("glog(" + n + ")");
		}
		
		return QRMath.LOG_TABLE[n];
	},
	
	gexp : function(n) {
	
		while (n < 0) {
			n += 255;
		}
	
		while (n >= 256) {
			n -= 255;
		}
	
		return QRMath.EXP_TABLE[n];
	},
	
	EXP_TABLE : new Array(256),
	
	LOG_TABLE : new Array(256)

};
	
for (var i = 0; i < 8; i++) {
	QRMath.EXP_TABLE[i] = 1 << i;
}
for (var i = 8; i < 256; i++) {
	QRMath.EXP_TABLE[i] = QRMath.EXP_TABLE[i - 4]
		^ QRMath.EXP_TABLE[i - 5]
		^ QRMath.EXP_TABLE[i - 6]
		^ QRMath.EXP_TABLE[i - 8];
}
for (var i = 0; i < 255; i++) {
	QRMath.LOG_TABLE[QRMath.EXP_TABLE[i] ] = i;
}

module.exports = QRMath;

};
modules['./QR8bitByte'] = function(module, exports, require) {
var QRMode = require('./QRMode');

function QR8bitByte(data) {
	this.mode = QRMode.MODE_8BIT_BYTE;
	this.data = data;
}

QR8bitByte.prototype = {

	getLength : function() {
		return this.data.length;
	},
	
	write : function(buffer) {
		for (var i = 0; i < this.data.length; i++) {
			// not JIS ...
			buffer.put(this.data.charCodeAt(i), 8);
		}
	}
};

module.exports = QR8bitByte;

};
modules['./QRPolynomial'] = function(module, exports, require) {
var QRMath = require('./QRMath');

function QRPolynomial(num, shift) {
	if (num.length === undefined) {
		throw new Error(num.length + "/" + shift);
	}

	var offset = 0;

	while (offset < num.length && num[offset] === 0) {
		offset++;
	}

	this.num = new Array(num.length - offset + shift);
	for (var i = 0; i < num.length - offset; i++) {
		this.num[i] = num[i + offset];
	}
}

QRPolynomial.prototype = {

	get : function(index) {
		return this.num[index];
	},
	
	getLength : function() {
		return this.num.length;
	},
	
	multiply : function(e) {
	
		var num = new Array(this.getLength() + e.getLength() - 1);
	
		for (var i = 0; i < this.getLength(); i++) {
			for (var j = 0; j < e.getLength(); j++) {
				num[i + j] ^= QRMath.gexp(QRMath.glog(this.get(i) ) + QRMath.glog(e.get(j) ) );
			}
		}
	
		return new QRPolynomial(num, 0);
	},
	
	mod : function(e) {
	
		if (this.getLength() - e.getLength() < 0) {
			return this;
		}
	
		var ratio = QRMath.glog(this.get(0) ) - QRMath.glog(e.get(0) );
	
		var num = new Array(this.getLength() );
		
		for (var i = 0; i < this.getLength(); i++) {
			num[i] = this.get(i);
		}
		
		for (var x = 0; x < e.getLength(); x++) {
			num[x] ^= QRMath.gexp(QRMath.glog(e.get(x) ) + ratio);
		}
	
		// recursive call
		return new QRPolynomial(num, 0).mod(e);
	}
};

module.exports = QRPolynomial;

};
modules['./QRRSBlock'] = function(module, exports, require) {
var QRErrorCorrectLevel = require('./QRErrorCorrectLevel');

function QRRSBlock(totalCount, dataCount) {
	this.totalCount = totalCount;
	this.dataCount  = dataCount;
}

QRRSBlock.RS_BLOCK_TABLE = [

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
	[11, 36, 12],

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

QRRSBlock.getRSBlocks = function(typeNumber, errorCorrectLevel) {
	
	var rsBlock = QRRSBlock.getRsBlockTable(typeNumber, errorCorrectLevel);
	
	if (rsBlock === undefined) {
		throw new Error("bad rs block @ typeNumber:" + typeNumber + "/errorCorrectLevel:" + errorCorrectLevel);
	}

	var length = rsBlock.length / 3;
	
	var list = [];
	
	for (var i = 0; i < length; i++) {

		var count = rsBlock[i * 3 + 0];
		var totalCount = rsBlock[i * 3 + 1];
		var dataCount  = rsBlock[i * 3 + 2];

		for (var j = 0; j < count; j++) {
			list.push(new QRRSBlock(totalCount, dataCount) );	
		}
	}
	
	return list;
};

QRRSBlock.getRsBlockTable = function(typeNumber, errorCorrectLevel) {

	switch(errorCorrectLevel) {
	case QRErrorCorrectLevel.L :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
	case QRErrorCorrectLevel.M :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
	case QRErrorCorrectLevel.Q :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
	case QRErrorCorrectLevel.H :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
	default :
		return undefined;
	}
};

module.exports = QRRSBlock;

};
modules['./QRUtil'] = function(module, exports, require) {
var QRMode = require('./QRMode');
var QRPolynomial = require('./QRPolynomial');
var QRMath = require('./QRMath');
var QRMaskPattern = require('./QRMaskPattern');

var QRUtil = {

    PATTERN_POSITION_TABLE : [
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
    ],

    G15 : (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0),
    G18 : (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0),
    G15_MASK : (1 << 14) | (1 << 12) | (1 << 10)    | (1 << 4) | (1 << 1),

    getBCHTypeInfo : function(data) {
        var d = data << 10;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) >= 0) {
            d ^= (QRUtil.G15 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) ) );    
        }
        return ( (data << 10) | d) ^ QRUtil.G15_MASK;
    },

    getBCHTypeNumber : function(data) {
        var d = data << 12;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) >= 0) {
            d ^= (QRUtil.G18 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) ) );    
        }
        return (data << 12) | d;
    },

    getBCHDigit : function(data) {

        var digit = 0;

        while (data !== 0) {
            digit++;
            data >>>= 1;
        }

        return digit;
    },

    getPatternPosition : function(typeNumber) {
        return QRUtil.PATTERN_POSITION_TABLE[typeNumber - 1];
    },

    getMask : function(maskPattern, i, j) {
        
        switch (maskPattern) {
            
        case QRMaskPattern.PATTERN000 : return (i + j) % 2 === 0;
        case QRMaskPattern.PATTERN001 : return i % 2 === 0;
        case QRMaskPattern.PATTERN010 : return j % 3 === 0;
        case QRMaskPattern.PATTERN011 : return (i + j) % 3 === 0;
        case QRMaskPattern.PATTERN100 : return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 === 0;
        case QRMaskPattern.PATTERN101 : return (i * j) % 2 + (i * j) % 3 === 0;
        case QRMaskPattern.PATTERN110 : return ( (i * j) % 2 + (i * j) % 3) % 2 === 0;
        case QRMaskPattern.PATTERN111 : return ( (i * j) % 3 + (i + j) % 2) % 2 === 0;

        default :
            throw new Error("bad maskPattern:" + maskPattern);
        }
    },

    getErrorCorrectPolynomial : function(errorCorrectLength) {

        var a = new QRPolynomial([1], 0);

        for (var i = 0; i < errorCorrectLength; i++) {
            a = a.multiply(new QRPolynomial([1, QRMath.gexp(i)], 0) );
        }

        return a;
    },

    getLengthInBits : function(mode, type) {

        if (1 <= type && type < 10) {

            // 1 - 9

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 10;
            case QRMode.MODE_ALPHA_NUM  : return 9;
            case QRMode.MODE_8BIT_BYTE  : return 8;
            case QRMode.MODE_KANJI      : return 8;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 27) {

            // 10 - 26

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 12;
            case QRMode.MODE_ALPHA_NUM  : return 11;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 10;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 41) {

            // 27 - 40

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 14;
            case QRMode.MODE_ALPHA_NUM  : return 13;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 12;
            default :
                throw new Error("mode:" + mode);
            }

        } else {
            throw new Error("type:" + type);
        }
    },

    getLostPoint : function(qrCode) {
        
        var moduleCount = qrCode.getModuleCount();
        var lostPoint = 0;
        var row = 0; 
        var col = 0;

        
        // LEVEL1
        
        for (row = 0; row < moduleCount; row++) {

            for (col = 0; col < moduleCount; col++) {

                var sameCount = 0;
                var dark = qrCode.isDark(row, col);

                for (var r = -1; r <= 1; r++) {

                    if (row + r < 0 || moduleCount <= row + r) {
                        continue;
                    }

                    for (var c = -1; c <= 1; c++) {

                        if (col + c < 0 || moduleCount <= col + c) {
                            continue;
                        }

                        if (r === 0 && c === 0) {
                            continue;
                        }

                        if (dark === qrCode.isDark(row + r, col + c) ) {
                            sameCount++;
                        }
                    }
                }

                if (sameCount > 5) {
                    lostPoint += (3 + sameCount - 5);
                }
            }
        }

        // LEVEL2

        for (row = 0; row < moduleCount - 1; row++) {
            for (col = 0; col < moduleCount - 1; col++) {
                var count = 0;
                if (qrCode.isDark(row,     col    ) ) count++;
                if (qrCode.isDark(row + 1, col    ) ) count++;
                if (qrCode.isDark(row,     col + 1) ) count++;
                if (qrCode.isDark(row + 1, col + 1) ) count++;
                if (count === 0 || count === 4) {
                    lostPoint += 3;
                }
            }
        }

        // LEVEL3

        for (row = 0; row < moduleCount; row++) {
            for (col = 0; col < moduleCount - 6; col++) {
                if (qrCode.isDark(row, col) && 
                        !qrCode.isDark(row, col + 1) && 
                         qrCode.isDark(row, col + 2) && 
                         qrCode.isDark(row, col + 3) && 
                         qrCode.isDark(row, col + 4) && 
                        !qrCode.isDark(row, col + 5) && 
                         qrCode.isDark(row, col + 6) ) {
                    lostPoint += 40;
                }
            }
        }

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount - 6; row++) {
                if (qrCode.isDark(row, col) &&
                        !qrCode.isDark(row + 1, col) &&
                         qrCode.isDark(row + 2, col) &&
                         qrCode.isDark(row + 3, col) &&
                         qrCode.isDark(row + 4, col) &&
                        !qrCode.isDark(row + 5, col) &&
                         qrCode.isDark(row + 6, col) ) {
                    lostPoint += 40;
                }
            }
        }

        // LEVEL4
        
        var darkCount = 0;

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount; row++) {
                if (qrCode.isDark(row, col) ) {
                    darkCount++;
                }
            }
        }
        
        var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
        lostPoint += ratio * 10;

        return lostPoint;       
    }

};

module.exports = QRUtil;

};
modules['./index'] = function(module, exports, require) {
//---------------------------------------------------------------------
// QRCode for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//   http://www.opensource.org/licenses/mit-license.php
//
// The word "QR Code" is registered trademark of 
// DENSO WAVE INCORPORATED
//   http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------
// Modified to work in node for this project (and some refactoring)
//---------------------------------------------------------------------

var QR8bitByte = require('./QR8bitByte');
var QRUtil = require('./QRUtil');
var QRPolynomial = require('./QRPolynomial');
var QRRSBlock = require('./QRRSBlock');
var QRBitBuffer = require('./QRBitBuffer');

function QRCode(typeNumber, errorCorrectLevel) {
	this.typeNumber = typeNumber;
	this.errorCorrectLevel = errorCorrectLevel;
	this.modules = null;
	this.moduleCount = 0;
	this.dataCache = null;
	this.dataList = [];
}

QRCode.prototype = {
	
	addData : function(data) {
		var newData = new QR8bitByte(data);
		this.dataList.push(newData);
		this.dataCache = null;
	},
	
	isDark : function(row, col) {
		if (row < 0 || this.moduleCount <= row || col < 0 || this.moduleCount <= col) {
			throw new Error(row + "," + col);
		}
		return this.modules[row][col];
	},

	getModuleCount : function() {
		return this.moduleCount;
	},
	
	make : function() {
		// Calculate automatically typeNumber if provided is < 1
		if (this.typeNumber < 1 ){
			var typeNumber = 1;
			for (typeNumber = 1; typeNumber < 40; typeNumber++) {
				var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, this.errorCorrectLevel);

				var buffer = new QRBitBuffer();
				var totalDataCount = 0;
				for (var i = 0; i < rsBlocks.length; i++) {
					totalDataCount += rsBlocks[i].dataCount;
				}

				for (var x = 0; x < this.dataList.length; x++) {
					var data = this.dataList[x];
					buffer.put(data.mode, 4);
					buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
					data.write(buffer);
				}
				if (buffer.getLengthInBits() <= totalDataCount * 8)
					break;
			}
			this.typeNumber = typeNumber;
		}
		this.makeImpl(false, this.getBestMaskPattern() );
	},
	
	makeImpl : function(test, maskPattern) {
		
		this.moduleCount = this.typeNumber * 4 + 17;
		this.modules = new Array(this.moduleCount);
		
		for (var row = 0; row < this.moduleCount; row++) {
			
			this.modules[row] = new Array(this.moduleCount);
			
			for (var col = 0; col < this.moduleCount; col++) {
				this.modules[row][col] = null;//(col + row) % 3;
			}
		}
	
		this.setupPositionProbePattern(0, 0);
		this.setupPositionProbePattern(this.moduleCount - 7, 0);
		this.setupPositionProbePattern(0, this.moduleCount - 7);
		this.setupPositionAdjustPattern();
		this.setupTimingPattern();
		this.setupTypeInfo(test, maskPattern);
		
		if (this.typeNumber >= 7) {
			this.setupTypeNumber(test);
		}
	
		if (this.dataCache === null) {
			this.dataCache = QRCode.createData(this.typeNumber, this.errorCorrectLevel, this.dataList);
		}
	
		this.mapData(this.dataCache, maskPattern);
	},

	setupPositionProbePattern : function(row, col)  {
		
		for (var r = -1; r <= 7; r++) {
			
			if (row + r <= -1 || this.moduleCount <= row + r) continue;
			
			for (var c = -1; c <= 7; c++) {
				
				if (col + c <= -1 || this.moduleCount <= col + c) continue;
				
				if ( (0 <= r && r <= 6 && (c === 0 || c === 6) ) || 
                     (0 <= c && c <= 6 && (r === 0 || r === 6) ) || 
                     (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
					this.modules[row + r][col + c] = true;
				} else {
					this.modules[row + r][col + c] = false;
				}
			}		
		}		
	},
	
	getBestMaskPattern : function() {
	
		var minLostPoint = 0;
		var pattern = 0;
	
		for (var i = 0; i < 8; i++) {
			
			this.makeImpl(true, i);
	
			var lostPoint = QRUtil.getLostPoint(this);
	
			if (i === 0 || minLostPoint >  lostPoint) {
				minLostPoint = lostPoint;
				pattern = i;
			}
		}
	
		return pattern;
	},
	
	createMovieClip : function(target_mc, instance_name, depth) {
	
		var qr_mc = target_mc.createEmptyMovieClip(instance_name, depth);
		var cs = 1;
	
		this.make();

		for (var row = 0; row < this.modules.length; row++) {
			
			var y = row * cs;
			
			for (var col = 0; col < this.modules[row].length; col++) {
	
				var x = col * cs;
				var dark = this.modules[row][col];
			
				if (dark) {
					qr_mc.beginFill(0, 100);
					qr_mc.moveTo(x, y);
					qr_mc.lineTo(x + cs, y);
					qr_mc.lineTo(x + cs, y + cs);
					qr_mc.lineTo(x, y + cs);
					qr_mc.endFill();
				}
			}
		}
		
		return qr_mc;
	},

	setupTimingPattern : function() {
		
		for (var r = 8; r < this.moduleCount - 8; r++) {
			if (this.modules[r][6] !== null) {
				continue;
			}
			this.modules[r][6] = (r % 2 === 0);		}
	
		for (var c = 8; c < this.moduleCount - 8; c++) {
			if (this.modules[6][c] !== null) {
				continue;
			}
			this.modules[6][c] = (c % 2 === 0);
		}
	},
	
	setupPositionAdjustPattern : function() {
	
		var pos = QRUtil.getPatternPosition(this.typeNumber);
		
		for (var i = 0; i < pos.length; i++) {
		
			for (var j = 0; j < pos.length; j++) {
			
				var row = pos[i];
				var col = pos[j];
				
				if (this.modules[row][col] !== null) {
					continue;
				}
				
				for (var r = -2; r <= 2; r++) {
				
					for (var c = -2; c <= 2; c++) {
					
						if (Math.abs(r) === 2 || 
                            Math.abs(c) === 2 ||
                            (r === 0 && c === 0) ) {
							this.modules[row + r][col + c] = true;
						} else {
							this.modules[row + r][col + c] = false;
						}
					}
				}
			}
		}
	},
	
	setupTypeNumber : function(test) {
	
		var bits = QRUtil.getBCHTypeNumber(this.typeNumber);
        var mod;
	
		for (var i = 0; i < 18; i++) {
			mod = (!test && ( (bits >> i) & 1) === 1);
			this.modules[Math.floor(i / 3)][i % 3 + this.moduleCount - 8 - 3] = mod;
		}
	
		for (var x = 0; x < 18; x++) {
			mod = (!test && ( (bits >> x) & 1) === 1);
			this.modules[x % 3 + this.moduleCount - 8 - 3][Math.floor(x / 3)] = mod;
		}
	},
	
	setupTypeInfo : function(test, maskPattern) {
	
		var data = (this.errorCorrectLevel << 3) | maskPattern;
		var bits = QRUtil.getBCHTypeInfo(data);
        var mod;
	
		// vertical		
		for (var v = 0; v < 15; v++) {
	
			mod = (!test && ( (bits >> v) & 1) === 1);
	
			if (v < 6) {
				this.modules[v][8] = mod;
			} else if (v < 8) {
				this.modules[v + 1][8] = mod;
			} else {
				this.modules[this.moduleCount - 15 + v][8] = mod;
			}
		}
	
		// horizontal
		for (var h = 0; h < 15; h++) {
	
			mod = (!test && ( (bits >> h) & 1) === 1);
			
			if (h < 8) {
				this.modules[8][this.moduleCount - h - 1] = mod;
			} else if (h < 9) {
				this.modules[8][15 - h - 1 + 1] = mod;
			} else {
				this.modules[8][15 - h - 1] = mod;
			}
		}
	
		// fixed module
		this.modules[this.moduleCount - 8][8] = (!test);
	
	},
	
	mapData : function(data, maskPattern) {
		
		var inc = -1;
		var row = this.moduleCount - 1;
		var bitIndex = 7;
		var byteIndex = 0;
		
		for (var col = this.moduleCount - 1; col > 0; col -= 2) {
	
			if (col === 6) col--;
	
			while (true) {
	
				for (var c = 0; c < 2; c++) {
					
					if (this.modules[row][col - c] === null) {
						
						var dark = false;
	
						if (byteIndex < data.length) {
							dark = ( ( (data[byteIndex] >>> bitIndex) & 1) === 1);
						}
	
						var mask = QRUtil.getMask(maskPattern, row, col - c);
	
						if (mask) {
							dark = !dark;
						}
						
						this.modules[row][col - c] = dark;
						bitIndex--;
	
						if (bitIndex === -1) {
							byteIndex++;
							bitIndex = 7;
						}
					}
				}
								
				row += inc;
	
				if (row < 0 || this.moduleCount <= row) {
					row -= inc;
					inc = -inc;
					break;
				}
			}
		}
		
	}

};

QRCode.PAD0 = 0xEC;
QRCode.PAD1 = 0x11;

QRCode.createData = function(typeNumber, errorCorrectLevel, dataList) {
	
	var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectLevel);
	
	var buffer = new QRBitBuffer();
	
	for (var i = 0; i < dataList.length; i++) {
		var data = dataList[i];
		buffer.put(data.mode, 4);
		buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
		data.write(buffer);
	}

	// calc num max data.
	var totalDataCount = 0;
	for (var x = 0; x < rsBlocks.length; x++) {
		totalDataCount += rsBlocks[x].dataCount;
	}

	if (buffer.getLengthInBits() > totalDataCount * 8) {
		throw new Error("code length overflow. (" + 
            buffer.getLengthInBits() + 
            ">" +  
            totalDataCount * 8 + 
            ")");
	}

	// end code
	if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
		buffer.put(0, 4);
	}

	// padding
	while (buffer.getLengthInBits() % 8 !== 0) {
		buffer.putBit(false);
	}

	// padding
	while (true) {
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD0, 8);
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD1, 8);
	}

	return QRCode.createBytes(buffer, rsBlocks);
};

QRCode.createBytes = function(buffer, rsBlocks) {

	var offset = 0;
	
	var maxDcCount = 0;
	var maxEcCount = 0;
	
	var dcdata = new Array(rsBlocks.length);
	var ecdata = new Array(rsBlocks.length);
	
	for (var r = 0; r < rsBlocks.length; r++) {

		var dcCount = rsBlocks[r].dataCount;
		var ecCount = rsBlocks[r].totalCount - dcCount;

		maxDcCount = Math.max(maxDcCount, dcCount);
		maxEcCount = Math.max(maxEcCount, ecCount);
		
		dcdata[r] = new Array(dcCount);
		
		for (var i = 0; i < dcdata[r].length; i++) {
			dcdata[r][i] = 0xff & buffer.buffer[i + offset];
		}
		offset += dcCount;
		
		var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
		var rawPoly = new QRPolynomial(dcdata[r], rsPoly.getLength() - 1);

		var modPoly = rawPoly.mod(rsPoly);
		ecdata[r] = new Array(rsPoly.getLength() - 1);
		for (var x = 0; x < ecdata[r].length; x++) {
            var modIndex = x + modPoly.getLength() - ecdata[r].length;
			ecdata[r][x] = (modIndex >= 0)? modPoly.get(modIndex) : 0;
		}

	}
	
	var totalCodeCount = 0;
	for (var y = 0; y < rsBlocks.length; y++) {
		totalCodeCount += rsBlocks[y].totalCount;
	}

	var data = new Array(totalCodeCount);
	var index = 0;

	for (var z = 0; z < maxDcCount; z++) {
		for (var s = 0; s < rsBlocks.length; s++) {
			if (z < dcdata[s].length) {
				data[index++] = dcdata[s][z];
			}
		}
	}

	for (var xx = 0; xx < maxEcCount; xx++) {
		for (var t = 0; t < rsBlocks.length; t++) {
			if (xx < ecdata[t].length) {
				data[index++] = ecdata[t][xx];
			}
		}
	}

	return data;

};

module.exports = QRCode;

};
  global.AureliaQRCode = requireModule('./index');
  global.AureliaQRErrorCorrectLevel = requireModule('./QRErrorCorrectLevel');
})(window);

  const STORAGE_KEY = "aurelia_pms_v3_redesign";

  const ID_TYPES = [
    "Aadhaar (UIDAI)",
    "PAN Card",
    "Passport",
    "Voter ID (EPIC)",
    "Driving Licence",
    "Government Employee ID",
    "Foreign Passport + Visa",
    "Other Government Photo ID"
  ];

  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1z"/>',
    rooms: '<path d="M3 19V6M3 14h18v5M21 14v-2a3 3 0 0 0-3-3h-7v5M7 10.5h.01"/>',
    stays: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    dining: '<path d="M6 3v7a2 2 0 0 0 4 0V3M8 10v11M17 3v18M17 3c-2.2 1.2-3 4-3 7s.8 4 3 4"/>',
    upi: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3M15 15h2"/>',
    guests: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    hk: '<path d="M3 21h18M5 21V9l7-6 7 6v12M9 14l2 2 4-4"/>',
    inv: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    exp: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    rep: '<path d="M3 3v18h18"/><path d="m18 9-5 5-4-4-3 3"/>',
    aud: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    set: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'
  };

  function svgIcon(name) {
    return '<svg viewBox="0 0 24 24">' + (ICONS[name] || ICONS.more) + '</svg>';
  }

  /* Helpers */
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const jsArg=value=>esc(JSON.stringify(String(value==null?"":value)));
  const IST_TZ = "Asia/Kolkata";
  const istDateParts = (date = new Date()) => {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: IST_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    return Object.fromEntries(parts.filter(x => x.type !== "literal").map(x => [x.type, Number(x.value)]));
  };
  const istHour = (date = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: IST_TZ, hour: "2-digit", hourCycle: "h23" }).format(date));
  const todayBase = () => { const p = istDateParts(); return new Date(Date.UTC(p.year, p.month - 1, p.day, 12)); };
  const dateAtOffset = n => { const d = todayBase(); d.setUTCDate(d.getUTCDate() + Number(n || 0)); return d; };
  const ymd = n => {
    const d = dateAtOffset(n);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  };
  const offsetFromYmd = s => {
    if (!s) return 0;
    const base = todayBase();
    const target = new Date(s + "T12:00:00Z");
    if (isNaN(target.getTime())) return 0;
    return Math.round((target - base) / 86400000);
  };
  const fmtDate = n => dateAtOffset(n).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
  const fmtDateFull = iso => {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-GB", { timeZone: IST_TZ, day: "2-digit", month: "short", year: "numeric" });
  };
  const fmtDateTime = iso => {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-GB", { timeZone: IST_TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  };

  /* Default Rich Seed Data for Immediate Live Preview */
  function createDefaultState() {
    const nowIso = new Date().toISOString();
    return {
      tab: "home",
      stayFilter: "all",
      roomFilter: "all",
      finTab: "pl",
      calOffset: 0,
      activeTable: 1,
      activeCat: "Mains",
      editMenu: false,
      nextId: 105,
      invoiceSeq: 14,
      settings: {
        name: "Aurelia PMS",
        tag: "Property operations, unified.",
        phone: "",
        addr: "",
        tax: "",
        gst: 0,
        upi: "",
        logoDataUrl: "",
        cur: "₹",
        checkInTime: "14:00",
        checkOutTime: "11:00",
        theme: "dark",
        terms: "Check-in from 14:00 and check-out by 11:00. Valid government photo ID is mandatory for every adult guest. Quiet hours run from 22:00 to 06:00."
      },
      restaurant: {
        name: "The Courtyard Dining Room",
        phone: "",
        addr: "",
        tax: "",
        gst: 5,
        cur: "₹"
      },
      autopilot: {
        releaseCleaned: true,
        cancelNoShow: false,
        suggestUpiMatch: true,
        autoBackup: true,
        cleaningMinutes: 45
      },
      rooms: [
        { n: "101", t: "Courtyard Suite", r: 4800, s: "occ" },
        { n: "102", t: "Courtyard Suite", r: 4800, s: "ready" },
        { n: "103", t: "Garden Villa", r: 6500, s: "occ" },
        { n: "104", t: "Garden Villa", r: 6500, s: "clean" },
        { n: "201", t: "Sanctuary Pavilion", r: 8200, s: "ready" },
        { n: "202", t: "Sanctuary Pavilion", r: 8200, s: "occ" },
        { n: "203", t: "Heritage Chamber", r: 3600, s: "ready" },
        { n: "204", t: "Heritage Chamber", r: 3600, s: "out" }
      ],
      guests: [
        { n: "Aarav Deshmukh", ph: "+91 98220 51204", em: "aarav.d@example.in", idt: "Aadhaar (UIDAI)", idn: "XXXX-XXXX-4921", occ: [{ n: "Meera Deshmukh", rel: "Spouse", idt: "Aadhaar (UIDAI)", idn: "XXXX-XXXX-8834" }], veh: [{ reg: "MH-12-TR-4409", ty: "SUV" }] },
        { n: "Priya Kulkarni", ph: "+91 97654 22190", em: "priya.k@example.in", idt: "Passport", idn: "Z4829104", occ: [], veh: [] },
        { n: "Rohan & Ananya Iyer", ph: "+91 99201 77412", em: "rohan.iyer@example.in", idt: "PAN Card", idn: "ABCPY4920K", occ: [{ n: "Ananya Iyer", rel: "Spouse", idt: "Aadhaar (UIDAI)", idn: "XXXX-XXXX-2217" }], veh: [{ reg: "MH-01-DK-9011", ty: "Sedan" }] },
        { n: "Vikramaditya Joshi", ph: "+91 98111 60345", em: "v.joshi@example.in", idt: "Driving Licence", idn: "MH15-2019004812", occ: [], veh: [] },
        { n: "Nandini Rao", ph: "+91 98450 31902", em: "nandini.rao@example.in", idt: "Aadhaar (UIDAI)", idn: "XXXX-XXXX-7740", occ: [], veh: [] }
      ],
      bookings: [
        { id: 101, g: "Aarav Deshmukh", room: "101", in: -1, out: 2, st: "in", checkInTime: "14:00", checkOutTime: "11:00", actualCheckInAt: nowIso, dc: 0, iv: "INV-2026-0011", ch: [{ l: "Dining · Saffron Thali (x2)", a: 1480, c: "din" }, { l: "Ayurvedic Steam Session", a: 1200, c: "ext" }], pays: [{ a: 5000, m: "Aurelia UPI", r: "UTR433198204112", at: nowIso }], extensionHistory: [] },
        { id: 102, g: "Priya Kulkarni", room: "103", in: -2, out: 0, st: "in", checkInTime: "13:30", checkOutTime: "11:00", actualCheckInAt: nowIso, dc: 500, iv: "INV-2026-0012", ch: [{ l: "Airport Transfer", a: 1500, c: "ext" }], pays: [{ a: 14000, m: "Aurelia UPI", r: "UTR433110029481", at: nowIso }], extensionHistory: [] },
        { id: 103, g: "Rohan & Ananya Iyer", room: "202", in: 0, out: 3, st: "in", checkInTime: "14:00", checkOutTime: "11:00", actualCheckInAt: nowIso, dc: 0, iv: "INV-2026-0013", ch: [], pays: [{ a: 8200, m: "Aurelia UPI", r: "UTR433188742100", at: nowIso }], extensionHistory: [] },
        { id: 104, g: "Vikramaditya Joshi", room: "102", in: 0, out: 2, st: "res", checkInTime: "15:00", checkOutTime: "11:00", dc: 0, ch: [], pays: [], extensionHistory: [] },
        { id: 105, g: "Nandini Rao", room: "201", in: 1, out: 4, st: "res", checkInTime: "14:00", checkOutTime: "11:00", dc: 0, ch: [], pays: [{ a: 4000, m: "Aurelia UPI", r: "UTR433100991234", at: nowIso }], extensionHistory: [] }
      ],
      cancelled: [],
      financialLedger: [],
      tables: [
        { n: 1, s: 2, guest: "Aarav Deshmukh", phone: "+91 98220 51204", room: "101", o: [{ name: "Saffron Dal Tadka", unit: 420, qty: 1 }, { name: "Artisanal Phulka Basket", unit: 180, qty: 2 }] },
        { n: 2, s: 4, guest: "", phone: "", room: "", o: [] },
        { n: 3, s: 4, guest: "Walk-in · Siddharth", phone: "+91 98230 11220", room: "", o: [{ name: "Kashmiri Kahwa", unit: 240, qty: 2 }, { name: "Paneer Tikka Angara", unit: 540, qty: 1 }] },
        { n: 4, s: 6, guest: "", phone: "", room: "", o: [] },
        { n: 5, s: 2, guest: "", phone: "", room: "", o: [] },
        { n: 6, s: 4, guest: "", phone: "", room: "", o: [] }
      ],
      menu: {
        Starters: [
          { name: "Paneer Tikka Angara", price: 540, desc: "Charcoal-grilled cottage cheese with smoked chili & mint" },
          { name: "Lotus Stem Crisps", price: 420, desc: "Honey-sesame glazed crisp lotus stem" },
          { name: "Roasted Tomato Tulsi Shorba", price: 290, desc: "Slow-simmered heirloom tomato broth" }
        ],
        Mains: [
          { name: "Royal Sattvic Thali", price: 740, desc: "Seasonal curries, dal, millet rotis, fragrant rice & sweet" },
          { name: "Saffron Dal Tadka", price: 420, desc: "Yellow lentils tempered with desi ghee & cumin" },
          { name: "Artisanal Phulka Basket", price: 180, desc: "Four hand-rolled whole wheat rotis" },
          { name: "Subz Dum Biryani", price: 580, desc: "Aged basmati baked under pastry seal with burhani raita" }
        ],
        Desserts: [
          { name: "Warm Moong Dal Halwa", price: 320, desc: "Slow-roasted lentils with cardamom & toasted pistachios" },
          { name: "Rose Petal Kulfi", price: 260, desc: "Hand-churned saffron milk ice with rose preserve" }
        ],
        Drinks: [
          { name: "Kashmiri Kahwa", price: 240, desc: "Green tea infused with saffron strands & crushed almonds" },
          { name: "Kokum Mint Cooler", price: 190, desc: "Konkan kokum extract with roasted cumin & lime" },
          { name: "Filter Kaapi", price: 160, desc: "Chikmagalur dark roast decoction with frothed milk" }
        ]
      },
      sales: [
        { id: "RS-2026-01", t: 2, guest: "Karan Mehta", phone: "+91 98211 00412", items: [{ name: "Royal Sattvic Thali", unit: 740, qty: 2 }], a: 1480, m: "Aurelia UPI", ref: "UTR433199012233", at: nowIso, status: "paid", postedToHotel: false }
      ],
      inventory: [
        { n: "Artisanal Bath Kit", q: 4, ro: 8, u: 180, price: 350, sellable: true },
        { n: "Mineral Water (1L Glass)", q: 36, ro: 15, u: 45, price: 90, sellable: true },
        { n: "Organic Cotton Bath Towel", q: 22, ro: 10, u: 420, price: 0, sellable: false },
        { n: "Kashmiri Saffron Tin (5g)", q: 3, ro: 5, u: 1450, price: 0, sellable: false }
      ],
      stockLedger: [
        { item: "Mineral Water (1L Glass)", delta: 24, note: "Supplier delivery", at: nowIso },
        { item: "Artisanal Bath Kit", delta: -3, note: "Room replenishment", at: nowIso }
      ],
      expenses: [
        { id: 1, t: "Organic Produce & Dairy", c: "Kitchen", a: 4200, v: false, at: nowIso },
        { id: 2, t: "Laundry & Linen Press", c: "Maintenance", a: 1850, v: false, at: nowIso },
        { id: 3, t: "Solar & Grid Electricity", c: "Utilities", a: 3100, v: false, at: nowIso }
      ],
      upiSessions: [
        { id: "UPI-901", kind: "folio", bookingId: 101, tableId: null, guestName: "Aarav Deshmukh", room: "101", amount: 12080, note: "Folio INV-2026-0011 balance", status: "ACTIVE", createdAt: nowIso, utr: "" }
      ],
      upiAlerts: [
        { id: "SIG-401", app: "Aurelia UPI Notification", amount: 12080, payer: "Aarav Deshmukh", utr: "433290184722", at: nowIso, status: "OPEN" }
      ],
      todayRevenue: 14680,
      histRevenue: [18400, 22100, 16900, 25600, 29800, 27400],
      audit: [
        { a: "Check-in", d: "Rohan & Ananya Iyer · Room 202 at 14:00", at: nowIso },
        { a: "Aurelia UPI payment", d: "₹8,200 · Room 202 · Ref UTR433188742100", at: nowIso },
        { a: "Restaurant bill settled", d: "Karan Mehta · Table 2 · ₹1,480 · Aurelia UPI", at: nowIso }
      ]
    };
  }

  let S = createDefaultState();
  let revenueChartInst = null;
  let donutChartInst = null;
  const DB_NAME = "aurelia_pms_device_store";
  const DB_VERSION = 1;
  const DB_STORE = "records";
  const DB_KEY = "current_state";
  let persistenceDb = null;
  let persistenceState = "checking";
  let persistenceMessage = "Checking durable device storage…";
  let persistenceLoadBlocked = false;
  let persistentStorageGranted = null;
  let pendingWrite = Promise.resolve();

  function setPersistenceState(state, message) {
    persistenceState = state;
    persistenceMessage = message || "";
    const alert = document.getElementById("persistence-alert");
    if (!alert) return;
    alert.hidden = state === "verified";
    alert.dataset.state = state;
    alert.textContent = persistenceMessage || (state === "verified"
      ? "PMS records are saved in this device's local database."
      : "Device storage is unavailable. Changes may be lost.");
  }

  function validatePersistedState(value) {
    if (!value || !Array.isArray(value.rooms) || !Array.isArray(value.bookings) ||
        !value.settings || typeof value.settings !== "object" || Array.isArray(value.settings)) return false;
    if (!value.rooms.every(x => x && typeof x === "object") || !value.bookings.every(x => x && typeof x === "object")) return false;
    const optionalArrays = ["guests", "inventory", "expenses", "tables", "sales", "audit", "histRevenue", "upiSessions", "upiAlerts", "cancelled", "financialLedger"];
    return optionalArrays.every(key => value[key] == null || Array.isArray(value[key]));
  }

  function collapseDuplicateCancellationJournals(entries) {
    const latestByCancellation = new Map();
    const retained = [];
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      const ref = String(entry?.ref || "");
      if (ref.startsWith("CANCEL-")) {
        if (latestByCancellation.has(ref)) continue;
        latestByCancellation.set(ref, entry);
      }
      retained.push(entry);
    }
    return retained.reverse();
  }

  function normalizeLoadedState(value) {
    if (!validatePersistedState(value)) throw new Error("Saved PMS data is incomplete or has an unsupported structure.");
    const defaults = createDefaultState();
    S = Object.assign(defaults, value);
    S.settings = Object.assign(defaults.settings, value.settings || {});
    S.restaurant = Object.assign(defaults.restaurant, value.restaurant || {});
    S.autopilot = Object.assign(defaults.autopilot, value.autopilot || {});
    S.menu = Object.assign(defaults.menu, value.menu || {});
    ["inventory", "expenses", "tables", "sales", "audit", "histRevenue", "upiSessions", "upiAlerts", "cancelled", "financialLedger"].forEach(key => {
      if (!Array.isArray(value[key])) S[key] = [];
    });
    if (!Array.isArray(value.guests)) {
      const names = [...new Set(S.bookings.map(b => String(b.g || "").trim()).filter(Boolean))];
      S.guests = names.map(n => ({ n, ph: "", em: "", idt: "Aadhaar (UIDAI)", idn: "", occ: [], veh: [] }));
    }
    if (S.tab === "more") S.tab = "set";
    const validTabs = ["home", "rooms", "stays", "upi", "dining", "guests", "hk", "inv", "exp", "rep", "aud", "set", "more"];
    if (!validTabs.includes(S.tab)) S.tab = "home";
    S.financialLedger = collapseDuplicateCancellationJournals(S.financialLedger);
    S.bookings = S.bookings.map(b => Object.assign({ oc: [], veh: [] }, b, {
      oc: Array.isArray(b.oc) ? b.oc : [],
      veh: Array.isArray(b.veh) ? b.veh : []
    }));
    S.guests = S.guests.filter(g => g && typeof g === "object").map(g => Object.assign({ occ: [], veh: [] }, g, {
      occ: Array.isArray(g.occ) ? g.occ : [],
      veh: Array.isArray(g.veh) ? g.veh : []
    }));
    if (!S.settings.name || S.settings.name === "Hari Om Retreat") S.settings.name = "Aurelia PMS";
    if (S.settings.tag === "Peace, comfort and mindful hospitality.") S.settings.tag = "Property operations, unified.";
    if (S.settings.addr === "14 Lotus Courtyard Road, Nashik, Maharashtra 422005") S.settings.addr = "";
    if (S.settings.upi === "hariomretreat@icici") S.settings.upi = "";
    if (String(S.restaurant.addr || "").includes("Hari Om Retreat")) S.restaurant.addr = "";
  }

  function openDeviceDatabase() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error("IndexedDB is not supported by this WebView/browser.")); return; }
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error("Could not open the device database."));
      request.onblocked = () => reject(new Error("The device database is blocked by another open app tab."));
    });
  }

  function readDeviceRecord(db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const req = tx.objectStore(DB_STORE).get(DB_KEY);
      req.onsuccess = () => resolve(req.result == null ? null : req.result);
      req.onerror = () => reject(req.error || new Error("Could not read the device database."));
      tx.onabort = () => reject(tx.error || new Error("Device database read was aborted."));
    });
  }

  function writeDeviceRecord(db, raw) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(raw, DB_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error("Device database write failed."));
      tx.onabort = () => reject(tx.error || new Error("Device database write was aborted."));
    });
  }

  function readLegacyStorage() {
    try { return { raw: (window.__aureliaStorage || window.localStorage).getItem(STORAGE_KEY), error: null }; }
    catch (error) { return { raw: null, error }; }
  }

  async function requestPersistentStorage() {
    try {
      if (navigator.storage && typeof navigator.storage.persist === "function") {
        persistentStorageGranted = await navigator.storage.persist();
      }
    } catch (_) { persistentStorageGranted = null; }
  }

  function markDeviceSaved() {
    if (persistentStorageGranted !== true) {
      setPersistenceState("warning", persistentStorageGranted === false
        ? "Saved on this device. Browser storage-persistence protection was not granted; export regular JSON backups."
        : "Saved on this device. Browser storage-persistence protection is not confirmed; export regular JSON backups.");
    } else {
      setPersistenceState("verified", "PMS records are saved in IndexedDB and browser storage-persistence protection was granted.");
    }
  }

  function migrateLegacyProjectState(value) {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        !Array.isArray(value.rooms) || !Array.isArray(value.b) ||
        !Array.isArray(value.g) || !Array.isArray(value.t) ||
        !value.set || typeof value.set !== "object" || Array.isArray(value.set) ||
        !value.menu || typeof value.menu !== "object" || Array.isArray(value.menu)) {
      throw new Error("Previous Aurelia PMS records do not match the supported v2 backup structure.");
    }
    const defaults = createDefaultState();
    const now = new Date().toISOString();
    const bookings = value.b.map((source, index) => {
      const booking = { ...source };
      booking.ch = (Array.isArray(source.ch) ? source.ch : []).map(item =>
        Array.isArray(item) ? { l: String(item[0] || "Charge"), a: Number(item[1]) || 0, c: String(item[2] || "ext") } : item
      );
      const pays = Array.isArray(source.pays) ? source.pays.slice() : [];
      const recorded = pays.reduce((sum, payment) => sum + Math.max(0, Number(payment.a) || 0), 0);
      const legacyPaid = Math.max(0, Number(source.p) || 0);
      if (legacyPaid > recorded + 0.009) {
        pays.push({
          a: Math.round((legacyPaid - recorded) * 100) / 100,
          m: "Previous PMS payment · migrated",
          r: "LEGACY-MIGRATION-" + String(source.id ?? index),
          at: source.updatedAt || source.actualCheckInAt || now,
          source: "legacy-v2-migration"
        });
      }
      booking.pays = pays;
      booking.extensionHistory = Array.isArray(source.extensionHistory) ? source.extensionHistory : [];
      return booking;
    });
    const tables = value.t.map(table => {
      const metadata = value.tableGuests && value.tableGuests[table.n] || {};
      const room = value.tableRooms && value.tableRooms[table.n];
      const orders = (Array.isArray(table.o) ? table.o : []).map(item => {
        if (!Array.isArray(item)) return {
          ...item,
          name: String(item.name || item.n || "Dining item"),
          qty: Math.max(1, Number(item.qty) || 1),
          unit: Math.max(0, Number(item.unit) || 0)
        };
        const qty = Math.max(1, Number(item[2]) || 1);
        const total = Math.max(0, Number(item[1]) || 0);
        const unit = Number.isFinite(Number(item[3])) && Number(item[3]) > 0
          ? Number(item[3]) : total / qty;
        return { name: String(item[0] || "Dining item"), unit, qty };
      });
      return { ...table, guest: metadata.name || table.guest || "", phone: metadata.phone || table.phone || "", room: room || table.room || "", o: orders };
    });
    const menu = Object.keys(value.menu).length
      ? Object.fromEntries(Object.entries(value.menu).map(([category, rows]) => [
          category,
          (Array.isArray(rows) ? rows : []).map(item => Array.isArray(item)
            ? { name: String(item[0] || "Menu item"), price: Number(item[1]) || 0, desc: String(item[2] || "") }
            : item)
        ]))
      : defaults.menu;
    const settings = {
      ...defaults.settings,
      ...value.set,
      name: value.set.name || value.set.n || defaults.settings.name,
      tag: value.set.tag || defaults.settings.tag,
      phone: value.set.phone || value.set.ph || "",
      addr: value.set.addr || "",
      upi: value.set.upi || "",
      cur: value.set.cur || "₹",
      terms: value.terms || value.set.terms || defaults.settings.terms
    };
    const sales = (Array.isArray(value.sales) ? value.sales : []).map(sale => ({
      ...sale,
      items: (Array.isArray(sale.items) ? sale.items : []).map(item => Array.isArray(item)
        ? { name: String(item[0] || "Dining item"), unit: Number(item[1]) || 0, qty: 1 }
        : item)
    }));
    const upiAlerts = (Array.isArray(value.sig) ? value.sig : []).map((alert, index) => ({
      id: String(alert.id || "legacy-alert-" + index),
      amount: Number(alert.amt ?? alert.amount) || 0,
      utr: String(alert.ref || alert.utr || ""),
      app: String(alert.app || "Previous PMS alert"),
      payer: String(alert.payer || alert.name || ""),
      at: alert.at || alert.receivedAt || now,
      status: ["reconciled", "RECONCILED"].includes(alert.st) ? "RECONCILED" : "OPEN"
    })).filter(alert => alert.amount > 0);
    const audit = (Array.isArray(value.aud) ? value.aud : []).map(entry => ({
      a: String(entry.a || entry.action || "Previous PMS event"),
      d: String(entry.d || entry.detail || ""),
      at: entry.at || now
    }));
    return {
      ...defaults,
      tab: ["home", "rooms", "stays", "upi", "dining", "guests", "hk", "inv", "exp", "rep", "aud", "set"].includes(value.tab) ? value.tab : "home",
      rooms: value.rooms,
      bookings,
      guests: value.g,
      inventory: Array.isArray(value.inv) ? value.inv : [],
      expenses: Array.isArray(value.exp) ? value.exp : [],
      tables,
      sales,
      audit,
      histRevenue: Array.isArray(value.hist) ? value.hist : [],
      todayRevenue: Number(value.today) || 0,
      settings,
      restaurant: { ...defaults.restaurant, ...(value.restaurant || {}) },
      menu,
      financialLedger: Array.isArray(value.financialLedger) ? value.financialLedger : [],
      cancelled: Array.isArray(value.cancelled) ? value.cancelled : [],
      upiAlerts,
      nextId: Math.max(Number(value.nextId) || 0, ...bookings.map(row => Number(row.id) || 0), 100) + 1,
      invoiceSeq: Number(value.invoiceSeq) || defaults.invoiceSeq,
      legacyBackupMetadata: value.bk || null,
      legacyInventoryLedger: Array.isArray(value.led) ? value.led : []
    };
  }

  async function loadState() {
    const legacy = readLegacyStorage();
    let projectLegacy = { raw: null, error: null };
    try { projectLegacy.raw = (window.__aureliaStorage || window.localStorage).getItem("aurelia_lodge_v2"); }
    catch (error) { projectLegacy.error = error; }
    let deviceDbReadCompleted = false;
    let deviceRecordPresent = false;
    try {
      persistenceDb = await openDeviceDatabase();
      const stored = await readDeviceRecord(persistenceDb);
      deviceDbReadCompleted = true;
      deviceRecordPresent = stored != null;
      if (stored != null) {
        const parsed = typeof stored === "string" ? JSON.parse(stored) : stored;
        normalizeLoadedState(parsed);
        const normalized = JSON.stringify(S);
        if (typeof stored !== "string" || normalized !== stored) await writeDeviceRecord(persistenceDb, normalized);
        await requestPersistentStorage();
        markDeviceSaved();
        return true;
      }

      if (legacy.raw) {
        const parsed = JSON.parse(legacy.raw);
        normalizeLoadedState(parsed);
        await writeDeviceRecord(persistenceDb, JSON.stringify(S));
        await requestPersistentStorage();
        markDeviceSaved();
        return true;
      }

      if (projectLegacy.raw) {
        try {
          normalizeLoadedState(migrateLegacyProjectState(JSON.parse(projectLegacy.raw)));
          const normalized = JSON.stringify(S);
          await writeDeviceRecord(persistenceDb, normalized);
          try {
            (window.__aureliaStorage || window.localStorage).setItem(STORAGE_KEY, normalized);
            if (window.localStorage.getItem(STORAGE_KEY) !== normalized) throw new Error("Migrated state read-back did not match.");
          } catch (_) { /* IndexedDB remains the authoritative committed copy. */ }
          await requestPersistentStorage();
          markDeviceSaved();
          addAudit("PMS data migration", "Previous Aurelia main-branch records migrated into the uploaded workspace schema; original source key retained.");
          await writeDeviceRecord(persistenceDb, JSON.stringify(S));
          return true;
        } catch (migrationError) {
          persistenceLoadBlocked = true;
          setPersistenceState("unavailable", "MIGRATION BLOCKED — previous Aurelia PMS records could not be mapped safely. Original records were retained. Restore a verified backup before continuing (" + String(migrationError.message || "validation failed").slice(0, 140) + ").");
          return false;
        }
      }
      if (projectLegacy.error) throw new Error("Could not read the previous Aurelia PMS data key safely.");

      normalizeLoadedState(S);
      await writeDeviceRecord(persistenceDb, JSON.stringify(S));
      await requestPersistentStorage();
      markDeviceSaved();
      return true;
    } catch (error) {
      const deviceDbWasOpened = !!persistenceDb;
      persistenceDb = null;
      if (legacy.raw) {
        try {
          normalizeLoadedState(JSON.parse(legacy.raw));
          persistenceLoadBlocked = false;
          setPersistenceState("fallback", "IndexedDB is unavailable. Records were loaded from legacy browser storage; persistence is best-effort and may be cleared by the browser. Export a JSON backup.");
          return true;
        } catch (legacyError) {
          persistenceLoadBlocked = true;
          setPersistenceState("unavailable", "PERSISTENCE ERROR — saved records could not be validated. Writes are blocked to protect existing data. Restore a verified JSON backup before continuing.");
          return false;
        }
      }
      if (projectLegacy.raw) {
        try {
          normalizeLoadedState(migrateLegacyProjectState(JSON.parse(projectLegacy.raw)));
          const normalized = JSON.stringify(S);
          window.localStorage.setItem(STORAGE_KEY, normalized);
          if (window.localStorage.getItem(STORAGE_KEY) !== normalized) throw new Error("Migrated browser state read-back did not match.");
          persistenceLoadBlocked = false;
          setPersistenceState("fallback", "Previous Aurelia PMS records were migrated to browser storage only because IndexedDB is unavailable. Export a verified JSON backup.");
          return true;
        } catch (migrationError) {
          persistenceLoadBlocked = true;
          setPersistenceState("unavailable", "MIGRATION BLOCKED — previous Aurelia PMS records were retained but could not be migrated safely. " + String(migrationError.message || "Storage unavailable").slice(0, 160));
          return false;
        }
      }
      if (projectLegacy.error) {
        persistenceLoadBlocked = true;
        setPersistenceState("unavailable", "PERSISTENCE UNAVAILABLE — the previous Aurelia PMS data key could not be read. New writes are blocked to protect existing records.");
        return false;
      }
      if (!legacy.error && !deviceRecordPresent && (!deviceDbWasOpened || deviceDbReadCompleted)) {
        try {
          const raw = JSON.stringify(S);
          window.localStorage.setItem(STORAGE_KEY, raw);
          if (window.localStorage.getItem(STORAGE_KEY) !== raw) throw new Error("Legacy storage read-back verification failed.");
          persistenceLoadBlocked = false;
          setPersistenceState("fallback", "IndexedDB is unavailable. Records are saved using browser storage only; this is not guaranteed durable. Export a JSON backup.");
          return true;
        } catch (_) { /* Continue to explicit unavailable state. */ }
      }
      persistenceLoadBlocked = true;
      const reason = error && error.message ? String(error.message).slice(0, 180) : "Unknown storage error";
      setPersistenceState("unavailable", `PERSISTENCE UNAVAILABLE — neither IndexedDB nor browser storage could be verified (${reason}). Changes will not be reported as saved. Do not clear app data; export or restore a verified backup after storage access is repaired.`);
      return false;
    }
  }

  function saveState(forceAfterValidatedRestore = false) {
    if (persistenceLoadBlocked && !forceAfterValidatedRestore) {
      // Preserve the original load/migration failure so render() cannot hide the
      // actionable storage diagnostic behind a generic save-blocked message.
      if (!persistenceMessage) {
        setPersistenceState("unavailable", "SAVE BLOCKED — existing device data could not be read safely. Restore a verified backup before making further changes.");
      }
      return Promise.resolve(false);
    }
    const serialized = JSON.stringify(S);
    let legacyMirrorError = null;
    try {
      (window.__aureliaStorage || window.localStorage).setItem(STORAGE_KEY, serialized);
      if (window.localStorage.getItem(STORAGE_KEY) !== serialized) throw new Error("Browser storage read-back verification failed.");
    } catch (error) { legacyMirrorError = error; }

    pendingWrite = pendingWrite.catch(() => false).then(async () => {
      if (persistenceDb) {
        try {
          await writeDeviceRecord(persistenceDb, serialized);
          persistenceLoadBlocked = false;
          markDeviceSaved();
          return true;
        } catch (error) {
          if (!legacyMirrorError) {
            persistenceLoadBlocked = false;
            setPersistenceState("fallback", "IndexedDB write failed. Latest records are mirrored to browser storage only; export a JSON backup and check app storage permissions.");
            return true;
          }
          setPersistenceState("unavailable", "NOT SAVED — both IndexedDB and browser storage writes failed. Changes currently exist only in memory.");
          return false;
        }
      }
      if (!legacyMirrorError) {
        persistenceLoadBlocked = false;
        setPersistenceState("fallback", "Records are saved using browser storage only; this is not guaranteed durable. Export a JSON backup.");
        return true;
      }
      setPersistenceState("unavailable", "NOT SAVED — " + (legacyMirrorError.message || "device storage write failed.") + " Changes currently exist only in memory.");
      return false;
    });
    return pendingWrite;
  }

  async function persistMutation(successMessage) {
    const saved = await saveState();
    if (!saved) {
      toast("NOT SAVED — device storage could not confirm this change. Do not rely on it; restore storage or backup first.");
      return false;
    }
    if (successMessage) toast(successMessage);
    return true;
  }

  /* Core Calculations */
  const cur = () => (S.settings && S.settings.cur) || "₹";
  const fmtMoney = n => cur() + Math.round(Number(n) || 0).toLocaleString("en-IN");
  const getRoom = num => S.rooms.find(r => String(r.n) === String(num));
  const getBooking = id => S.bookings.find(b => Number(b.id) === Number(id));
  const bookingCreatedAt = booking => {
    const raw = booking?.createdAt || booking?.created_at || booking?.bookedAt || booking?.reservationCreatedAt || booking?.created || "";
    const parsed = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  function sortBookingsNewestFirst(bookings) {
    return bookings.slice().sort((a, b) => {
      const timeDifference = bookingCreatedAt(b) - bookingCreatedAt(a);
      if (timeDifference) return timeDifference;
      return Number(b.id || 0) - Number(a.id || 0);
    });
  }
  const getGuest = name => S.guests.find(g => String(g.n || "").toLowerCase() === String(name || "").toLowerCase());
  const nightsOf = b => Math.max(1, Number(b.out) - Number(b.in));
  const bookingNightlyRate = b => Number.isFinite(Number(b.rateAtBooking)) && Number(b.rateAtBooking) > 0
    ? Number(b.rateAtBooking) : (Number((getRoom(b.room) || {}).r) || 0);
  const roomSubtotal = b => nightsOf(b) * bookingNightlyRate(b);
  const chargesSubtotal = b => (Array.isArray(b?.ch) ? b.ch : []).reduce((sum, charge) => {
    const amount = Number(charge?.a);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0);
  const bookingTotal = b => {
    const nights = Number(nightsOf(b)), rate = Number(bookingNightlyRate(b)), discount = Number(b?.dc) || 0;
    if (!Number.isSafeInteger(nights) || nights < 1 || !Number.isFinite(rate) || rate < 0 || !Number.isFinite(discount) || discount < 0) return 0;
    const total = nights * rate + chargesSubtotal(b) - discount;
    return Number.isFinite(total) ? Math.max(0, Math.round(total * 100) / 100) : 0;
  };
  const bookingPaid = b => (Array.isArray(b?.pays) ? b.pays : []).reduce((sum, payment) => {
    const amount = Number(payment?.a);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0);
  const bookingDue = b => Math.max(0, Math.round((bookingTotal(b) - bookingPaid(b)) * 100) / 100);
  const isRoomFree = (roomNum, start, end, excludeId) => {
    const room = getRoom(roomNum);
    const from = Number(start), to = Number(end);
    if (!room || room.s === "out" || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) return false;
    return !S.bookings.some(b =>
      Number(b.id) !== Number(excludeId) &&
      String(b.room) === String(roomNum) &&
      b.st !== "done" &&
      Number.isFinite(Number(b.in)) && Number.isFinite(Number(b.out)) &&
      Number(b.in) < to && Number(b.out) > from
    );
  };
  const addAudit = (a, d) => {
    S.audit.unshift({ a, d, at: new Date().toISOString() });
    if (S.audit.length > 120) S.audit.length = 120;
  };
  const idComplete = g => !!(g && String(g.idn || "").trim());

  /* Toast & Modal */
  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    const statusSuffix = persistenceState === "unavailable" && /saved|restored|updated|created|deleted|added|settled|checked in|checked out|posted|recorded/i.test(String(msg || ""))
      ? " · NOT SAVED TO DEVICE" : persistenceState === "fallback" ? " · BROWSER STORAGE ONLY" : "";
    el.textContent = String(msg || "") + statusSuffix;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
  }

  function propertyLogoMarkup(className = "") {
    const value = String(S.settings?.logoDataUrl || "");
    if (value.length > 420000 || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return "";
    return '<img class="' + esc(className) + '" src="' + esc(value) + '" alt="">';
  }

  async function optimizePropertyLogo(file) {
    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!file || !allowedTypes.includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP property logo. SVG and other formats are not accepted.");
    if (file.size > 5 * 1024 * 1024) throw new Error("Property logo must be 5 MB or smaller.");
    if (typeof createImageBitmap !== "function") throw new Error("This browser cannot safely process the logo. Use a supported Android WebView or a current browser.");
    const bitmap = await createImageBitmap(file);
    try {
      if (!bitmap.width || !bitmap.height) throw new Error("The selected logo image is invalid.");
      const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Logo image processing is unavailable.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.84));
      if (!blob || blob.size > 300 * 1024) throw new Error("The optimized logo must be 300 KB or smaller.");
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Logo encoding failed."));
        reader.onerror = () => reject(new Error("Logo file could not be read."));
        reader.readAsDataURL(blob);
      });
    } finally {
      bitmap.close?.();
    }
  }

  function printActiveDocument(button) {
    if (document.body.classList.contains("printing-document")) return;
    const panel = button?.closest(".modal-panel") || document.getElementById("modal-panel");
    const documents = panel ? [...panel.querySelectorAll(".print-area")] : [];
    if (documents.length !== 1) {
      toast(documents.length ? "Select one invoice or receipt to print at a time." : "No invoice or receipt is open for printing.");
      return;
    }
    const target = documents[0];
    target.classList.add("print-target");
    document.body.classList.add("printing-document");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      target.classList.remove("print-target");
      document.body.classList.remove("printing-document");
      window.removeEventListener("afterprint", cleanup);
      window.removeEventListener("focus", cleanup);
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    window.addEventListener("focus", cleanup, { once: true });
    try { window.print(); }
    catch (error) { cleanup(); toast("The print dialog could not be opened."); }
  }

  let modalReturnFocus = null;
  function openModal(title, subtitle, bodyHtml, options = {}) {
    const root = document.getElementById("modal-root");
    const panel = document.getElementById("modal-panel");
    if (!root.classList.contains("show")) modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.classList.toggle("cancellation-modal", options.modalClass === "cancellation-modal");
    panel.innerHTML =
      '<div class="modal-head no-print">' +
        '<div><h2 id="modal-title">' + esc(title) + '</h2>' + (subtitle ? '<div class="muted" style="margin-top:3px">' + esc(subtitle) + '</div>' : '') + '</div>' +
        '<button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">✕</button>' +
      '</div>' +
      bodyHtml;
    root.classList.add("show");
    renderUpiQrBlocks(panel);
    requestAnimationFrame(() => {
      const focusTarget = options.focusId ? document.getElementById(options.focusId) : panel.querySelector("[autofocus], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])");
      (focusTarget || panel).focus({ preventScroll: true });
      if (options.focusId) focusTarget?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  function closeModal() {
    document.getElementById("modal-root").classList.remove("show");
    document.getElementById("modal-panel").classList.remove("cancellation-modal");
    const returnTarget = modalReturnFocus;
    modalReturnFocus = null;
    if (returnTarget?.isConnected && typeof returnTarget.focus === "function") requestAnimationFrame(() => returnTarget.focus({ preventScroll: true }));
  }

  function buildUpiUri(amount, note, ref) {
    const vpa = String(S.settings.upi || "").trim();
    if (!vpa || !vpa.includes("@")) return "";
    const value = Math.max(0, Number(amount) || 0);
    if (!(value > 0)) return "";
    const params = new URLSearchParams({
      pa: vpa,
      pn: S.settings.name || "Aurelia PMS",
      am: value.toFixed(2),
      cu: "INR",
      tn: note || "Aurelia PMS Payment",
      tr: ref || ("AUR" + Date.now())
    });
    return "upi://pay?" + params.toString();
  }

  function buildUpiVpaUri() {
    const vpa = String(S.settings.upi || "").trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(vpa)) return "";
    return "upi://pay?" + new URLSearchParams({ pa: vpa, pn: S.settings.name || "Aurelia PMS", cu: "INR", tn: "Aurelia PMS Payment" }).toString();
  }

  function upiStaticQrAction(uri, vpa) {
    if (!uri) return '<div class="checkout-note">Add your UPI ID in Settings to generate a reusable receive-money QR.</div>';
    return `<div class="upi-qr-panel"><canvas class="upi-qr-canvas" data-upi-qr="${esc(uri)}" width="256" height="256" role="img" aria-label="Reusable UPI receive QR for ${esc(vpa)}"></canvas><div class="upi-qr-caption">Reusable · payer enters amount</div></div>
      <div class="row-wrap no-print" style="justify-content:center;margin-top:8px">
        <button class="btn sm ghost" type="button" data-action="upi-copy-link" data-uri="${esc(uri)}">Copy UPI Link</button>
        <button class="btn sm ghost" type="button" data-action="upi-share" data-uri="${esc(uri)}" data-amount="0">Share QR / Details</button>
        <button class="btn sm ghost" type="button" data-action="upi-download-qr" data-uri="${esc(uri)}">Download QR</button>
      </div>`;
  }

  /* UPI payloads are encoded locally: QR rendering works offline and does not upload payment data. */
  function upiIntentAction(uri, amount, vpa) {
    return `<div class="upi-qr-panel">
      <canvas class="upi-qr-canvas" data-upi-qr="${esc(uri)}" width="256" height="256" role="img" aria-label="Scan to pay ${esc(fmtMoney(amount))} to ${esc(vpa || "configured UPI ID")}"></canvas>
      <div class="upi-qr-caption">Scan with any supported UPI app</div>
    </div>
    <div class="checkout-note no-print" style="margin-top:10px;text-align:center;color:#294438;background:#edf4ee;border-color:#c9d8c9"><strong>Guest pays on their own device:</strong> Share the link with the guest. They tap it on their phone, choose their own installed UPI app, and approve the prefilled exact amount. Staff must not open a UPI app or initiate payment on the guest’s behalf. Opening the app is not proof of payment.</div>
    <div class="row-wrap no-print" style="justify-content:center;margin-top:10px">
      <button class="btn sm ghost" type="button" data-action="upi-copy-link" data-uri="${esc(uri)}">Copy UPI Link</button>
      <button class="btn sm ghost" type="button" data-action="upi-share" data-uri="${esc(uri)}" data-amount="${Number(amount)||0}">Share QR / Details</button>
      <button class="btn sm ghost" type="button" data-action="upi-download-qr" data-uri="${esc(uri)}">Download QR</button>
    </div>
    <div class="dim" style="margin-top:8px;text-align:center">UPI ID: <strong>${esc(vpa || "Not configured")}</strong> · Fixed amount ${fmtMoney(amount)} · Guest chooses UPI app · Verify the bank credit before posting; UTR is optional.</div>`;
  }

  function renderUpiQrBlocks(scope) {
    if (!window.AureliaQRCode) return;
    (scope || document).querySelectorAll("canvas[data-upi-qr]").forEach(canvas => {
      if (canvas.dataset.rendered === "true") return;
      const payload = canvas.getAttribute("data-upi-qr") || "";
      if (!payload) return;
      try {
        const qr = new window.AureliaQRCode(-1, window.AureliaQRErrorCorrectLevel.M);
        qr.addData(payload); qr.make();
        const ctx = canvas.getContext("2d");
        const size = canvas.width || 256, quiet = 4, count = qr.getModuleCount();
        const cell = Math.floor(size / (count + quiet * 2));
        const drawn = cell * (count + quiet * 2), offset = Math.floor((size - drawn) / 2);
        ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = "#071610";
        for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) {
          if (qr.isDark(row, col)) ctx.fillRect(offset + (col + quiet) * cell, offset + (row + quiet) * cell, cell, cell);
        }
        canvas.dataset.rendered = "true";
      } catch (error) {
        const ctx = canvas.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle = "#a00"; ctx.font = "12px sans-serif"; ctx.fillText("QR could not be generated", 12, 24);
      }
    });
  }

  function findUpiQr(uri) {
    return Array.from(document.querySelectorAll("canvas[data-upi-qr]")).find(c => c.getAttribute("data-upi-qr") === uri);
  }

  function guestWhatsAppAction(phone, guestName) {
    const digits = normalizeWhatsAppPhone(phone);
    if (!digits) { toast("Add a valid guest phone number with country code first."); return; }
    const message = "Hello " + String(guestName || "Guest").trim() + ", this is " + String(S.settings.name || "Aurelia PMS") + ". How can we assist you?";
    const url = "https://wa.me/" + digits + "?text=" + encodeURIComponent(message);
    if (window.AureliaPmsContext?.launchExternalUrl) window.AureliaPmsContext.launchExternalUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }

  function normalizeWhatsAppPhone(value) {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15 ? digits : "";
  }

  function buildUpiShareMessage(sess, uri) {
    return [
      "Aurelia PMS · Aurelia UPI payment request",
      `Guest: ${sess.guestName || "Guest"}`,
      `Folio: ${sess.note || sess.id}`,
      `Exact amount due: ${fmtMoney(sess.amount)}`,
      `UPI payment link: ${uri}`,
      "Tap the link on your phone, choose your preferred UPI app, and approve the exact amount.",
      "Payment is confirmed only after the receiving bank credit is verified."
    ].join("\n");
  }

  async function shareFolioPaymentToWhatsApp(sessId) {
    const sess = S.upiSessions.find(x => x.id === sessId && x.status === "ACTIVE");
    if (!sess) { toast("This payment request is no longer active."); return; }
    const uri = buildUpiUri(sess.amount, sess.note, sess.id);
    if (!uri) { toast("Configure a valid Aurelia UPI receiving ID first."); return; }
    const phone = normalizeWhatsAppPhone(sess.guestPhone);
    const message = buildUpiShareMessage(sess, uri);
    if (!phone) {
      if (navigator.share) {
        try { await navigator.share({ title: "Aurelia PMS · Aurelia UPI", text: message }); return; }
        catch (error) { if (error && error.name === "AbortError") return; }
      }
      copyText(message, "Payment request copied. Add the guest's WhatsApp number and send it.");
      return;
    }
    const url = "https://wa.me/" + phone + "?text=" + encodeURIComponent(message);
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function shareUpiPayment(uri, amount) {
    const amountLine = Number(amount) > 0 ? `Amount: ${fmtMoney(amount)}` : "Amount: Enter the amount in your UPI app";
    const text = `Aurelia PMS payment request\n${amountLine}\nPayee: ${S.settings.name || "Aurelia PMS"}\nUPI ID: ${S.settings.upi || ""}\nOpen this link on your own phone to choose your UPI app and pay: ${uri}\n\nPlease pay only the amount shown. Payment is confirmed only after the bank credit is verified.`;
    const canvas = findUpiQr(uri);
    try {
      if (canvas && canvas.toBlob && navigator.share) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
        if (blob) {
          const file = new File([blob], "Aurelia-UPI-QR.png", { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ title: "Aurelia PMS UPI Payment", text, files: [file] }); return;
          }
        }
      }
      if (navigator.share) { await navigator.share({ title: "Aurelia PMS UPI Payment", text }); return; }
    } catch (error) { if (error && error.name === "AbortError") return; }
    copyText(text, "Payment details copied. Paste them into WhatsApp or another chat.");
  }

  function downloadUpiQr(uri) {
    const canvas = findUpiQr(uri);
    if (!canvas) { toast("Payment QR is not ready yet."); return; }
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png"); link.download = "Aurelia-UPI-QR.png";
    document.body.appendChild(link); link.click(); link.remove();
    toast("UPI QR downloaded");
  }

  /* Navigation Structure */
  const SIDEBAR_GROUPS = [
    {
      label: "Front Desk",
      items: [
        ["home", "Overview", "home"],
        ["rooms", "Rooms", "rooms"],
        ["stays", "Bookings", "stays"],
        ["dining", "Dining POS", "dining"],
        ["upi", "Folios & Payments", "upi"]
      ]
    },
    {
      label: "Operations",
      items: [
        ["guests", "Guests", "guests"],
        ["hk", "Housekeeping", "hk"],
        ["inv", "Inventory", "inv"],
        ["exp", "Expenses", "exp"]
      ]
    },
    {
      label: "Governance",
      items: [
        ["rep", "Finance & Reports", "rep"],
        ["aud", "Audit Log", "aud"],
        ["set", "Settings & Backup", "set"]
      ]
    }
  ];

  const MOBILE_TABS = [
    ["home", "Overview", "home"],
    ["rooms", "Rooms", "rooms"],
    ["stays", "Bookings", "stays"],
    ["upi", "Folios", "upi"],
    ["dining", "Dining", "dining"],
    ["set", "Settings", "set"]
  ];

  const TAB_TITLES = {
    home: "Overview",
    rooms: "Rooms",
    stays: "Bookings",
    dining: "The Dining Room",
    upi: "Folios & Payments",
    guests: "Guest Directory",
    hk: "Housekeeping",
    inv: "Inventory & Stock",
    exp: "Operating Expenses",
    rep: "Finance & Reports",
    aud: "Audit Trail",
    set: "Settings & Backup",
    more: "Operations Vault"
  };

  function getNavBadge(key) {
    if (key === "hk") {
      const n = S.rooms.filter(r => r.s === "clean").length;
      return n ? `<span class="nav-badge alert">${n}</span>` : "";
    }
    if (key === "inv") {
      const n = S.inventory.filter(x => Number(x.q) <= Number(x.ro)).length;
      return n ? `<span class="nav-badge alert">${n}</span>` : "";
    }
    if (key === "upi") {
      const n = S.upiSessions.filter(x => x.status === "ACTIVE").length + S.upiAlerts.filter(x => x.status === "OPEN").length;
      return n ? `<span class="nav-badge">${n}</span>` : "";
    }
    if (key === "stays") {
      const n = S.bookings.filter(b => b.st === "res" && Number(b.in) <= 0).length;
      return n ? `<span class="nav-badge">${n}</span>` : "";
    }
    return "";
  }

  function renderNav() {
    const propertyLabel = S.settings.name && S.settings.name !== "Aurelia PMS" ? S.settings.name : "Property Workspace";
    const logoMarkup = propertyLogoMarkup("brand-logo");
    const fallbackMark = '<svg viewBox="0 0 24 24"><path d="M12 2.8 19.2 6v5.4c0 4.6-3 8.2-7.2 9.8-4.2-1.6-7.2-5.2-7.2-9.8V6L12 2.8Z"/><path d="M8.5 14.8 12 8.2l3.5 6.6M9.7 12.6h4.6"/></svg>';
    document.querySelectorAll(".brand-mark").forEach(mark => {
      mark.innerHTML = logoMarkup || fallbackMark;
      mark.classList.toggle("has-property-logo", !!logoMarkup);
    });
    document.getElementById("sb-property-name").textContent = propertyLabel;
    document.getElementById("mob-property-name").textContent = propertyLabel;
    document.getElementById("topbar-title").textContent = TAB_TITLES[S.tab] || "Aurelia PMS";
    document.getElementById("topbar-rail").textContent = (cur() + " INR · Aurelia UPI");
    const sb = document.getElementById("sidebar-nav");
    sb.innerHTML = SIDEBAR_GROUPS.map(g =>
      '<div class="nav-group-label">' + esc(g.label) + '</div>' +
      g.items.map(([key, label, icon]) =>
        `<button class="nav-item ${S.tab === key ? "active" : ""}" type="button" data-nav="${key}">${svgIcon(icon)}<span>${esc(label)}</span>${getNavBadge(key)}</button>`
      ).join("")
    ).join("");

    const dock = document.getElementById("mobile-dock");
    const settingsChildren = ["guests", "hk", "inv", "exp", "rep", "aud", "set", "more"];
    dock.innerHTML = MOBILE_TABS.map(([key, label, icon]) => {
      const active = key === "set" ? settingsChildren.includes(S.tab) : S.tab === key;
      return `<button class="dock-btn ${active ? "active" : ""}" type="button" data-nav="${key}" aria-current="${active ? "page" : "false"}">${svgIcon(icon)}<span>${esc(label)}</span></button>`;
    }).join("");

    const themeBtn = document.getElementById("btn-theme-toggle");
    const isLight = S.settings.theme === "light";
    document.body.dataset.theme = isLight ? "light" : "dark";
    themeBtn.innerHTML = isLight
      ? '<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
      : '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>';
  }

  /* ================= VIEWS ================= */
  const VIEWS = {
    home() {
      const inHouse = S.bookings.filter(b => b.st === "in");
      const activeRooms = S.rooms.filter(r => r.s !== "out");
      const occupiedRooms = activeRooms.filter(r => r.s === "occ");
      const occPct = activeRooms.length ? Math.round((occupiedRooms.length / activeRooms.length) * 100) : null;
      const arriving = S.bookings.filter(b => b.st === "res" && Number(b.in) === 0);
      const departing = S.bookings.filter(b => b.st === "in" && Number(b.out) === 0);
      const outstandingFolios = inHouse.map(b => ({ booking: b, due: bookingDue(b) })).filter(item => item.due > 0);
      const outstandingTotal = outstandingFolios.reduce((sum, item) => sum + item.due, 0);
      const lowStock = S.inventory.filter(x => Number(x.q) <= Number(x.ro));
      const cleaningRooms = S.rooms.filter(r => r.s === "clean");
      const hr = istHour();
      const greeting = hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
      const roomTypes = [...new Set(activeRooms.map(r => r.t))];
      const alertsHtml = (cleaningRooms.length || lowStock.length)
        ? `<div class="dashboard-alerts">
            ${cleaningRooms.length ? `<div class="card card-tight row">
              <div><span class="tag clean">Housekeeping</span> <strong style="margin-left:6px">${cleaningRooms.length} room${cleaningRooms.length > 1 ? "s" : ""} need cleaning</strong><div class="dim" style="margin-top:3px">Rooms ${cleaningRooms.map(r => esc(r.n)).join(", ")}</div></div>
              <button class="btn sm ghost" type="button" data-nav="hk">Manage</button>
            </div>` : ""}
            ${lowStock.length ? `<div class="card card-tight row">
              <div><span class="tag out">Low Stock</span> <strong style="margin-left:6px">${lowStock.length} item${lowStock.length > 1 ? "s" : ""} below reorder</strong><div class="dim" style="margin-top:3px">${lowStock.map(x => esc(x.n)).join(", ")}</div></div>
              <button class="btn sm ghost" type="button" data-nav="inv">Restock</button>
            </div>` : ""}
          </div>`
        : "";

      return `
        <section class="hero">
          <div class="hero-content">
            <div class="hero-eyebrow">${greeting} · ${fmtDateFull(new Date().toISOString())} · IST</div>
            <h1>${esc(S.settings.name)}</h1>
            <p class="hero-tagline">${esc(S.settings.tag)}</p>
          </div>
          <div class="avail-bar">
            <div class="avail-field">
              <label for="avail-in">Arrival</label>
              <input id="avail-in" type="date" value="${ymd(0)}">
            </div>
            <div class="avail-field">
              <label for="avail-out">Departure</label>
              <input id="avail-out" type="date" value="${ymd(2)}">
            </div>
            <button class="btn" type="button" data-action="check-avail">Check Suites</button>
          </div>
        </section>

        ${alertsHtml}

        <div class="grid g4" style="margin-bottom:16px">
          <div class="card kpi-card">
            <div class="kpi-label">Occupancy</div>
            <div class="kpi-value">${occPct == null ? "—" : occPct + "%"}</div>
            <div class="kpi-sub"><span class="kpi-up">${occupiedRooms.length} of ${activeRooms.length}</span> active suites</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-label">In-House Stays</div>
            <div class="kpi-value">${inHouse.length}</div>
            <div class="kpi-sub">Checked-in bookings</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-label">Arrivals Today</div>
            <div class="kpi-value">${arriving.length}</div>
            <div class="kpi-sub">Awaiting check-in</div>
          </div>
          <div class="card kpi-card">
            <div class="kpi-label">In-House Folio Due</div>
            <div class="kpi-value kpi-accent">${fmtMoney(outstandingTotal)}</div>
            <div class="kpi-sub">${outstandingFolios.length} unpaid in-house folio${outstandingFolios.length === 1 ? "" : "s"}</div>
          </div>
        </div>

        <div class="grid g2-wide" style="margin-bottom:16px">
          <div class="card">
            <div class="row" style="margin-bottom:12px">
              <div>
                <h3 style="font-size:22px">Open Folios</h3>
                <div class="dim">Outstanding balances for checked-in stays</div>
              </div>
              <button class="btn xs ghost" type="button" data-nav="stays">All Stays</button>
            </div>
            <div class="list-rows">
              ${outstandingFolios.slice(0, 6).map(({ booking, due }) => `
                <div class="list-item">
                  <div class="item-main"><strong>${esc(booking.g || "Guest")}</strong><small>Room ${esc(booking.room)} · Balance ${fmtMoney(due)}</small></div>
                  <button class="btn xs ghost" type="button" data-action="folio" data-id="${esc(booking.id)}">Open</button>
                </div>
              `).join("") || '<div class="empty-state">No outstanding in-house folio balances.</div>'}
            </div>
          </div>

          <div class="card">
            <div class="row" style="margin-bottom:12px">
              <div>
                <h3 style="font-size:22px">Active Room Mix</h3>
                <div class="dim">Occupied rooms by room type</div>
              </div>
              <button class="btn xs ghost" type="button" data-nav="rooms">All Rooms</button>
            </div>
            <div class="stack">
              ${roomTypes.map(type => {
                const group = activeRooms.filter(r => r.t === type);
                const occ = group.filter(r => r.s === "occ").length;
                const pct = group.length ? Math.round((occ / group.length) * 100) : 0;
                return `<div>
                  <div class="row"><span style="font-size:13.5px;font-weight:500">${esc(type)}</span><span class="dim">${occ}/${group.length} occupied (${pct}%)</span></div>
                  <div class="bar"><i style="width:${pct}%"></i></div>
                </div>`;
              }).join("") || '<div class="empty-state">No active rooms to summarize.</div>'}
            </div>
          </div>
        </div>

        <div class="grid g2">
          <div class="card">
            <div class="row" style="margin-bottom:8px">
              <h3 style="font-size:22px">Arriving Today</h3>
              <span class="tag clean">${arriving.length} pending</span>
            </div>
            <div class="list-rows">
              ${arriving.map(b => `
                <div class="list-item">
                  <div class="avatar">${esc((b.g || "?")[0])}</div>
                  <div class="item-main">
                    <strong>${esc(b.g)}</strong>
                    <small>Room ${esc(b.room)} · ${fmtDate(b.in)} – ${fmtDate(b.out)} · Planned ${esc(b.checkInTime || "14:00")}</small>
                  </div>
                  <button class="btn sm" type="button" data-action="checkin" data-id="${esc(b.id)}">Check In</button>
                </div>
              `).join("") || '<div class="empty-state">No arrivals scheduled for today.</div>'}
            </div>
          </div>

          <div class="card">
            <div class="row" style="margin-bottom:8px">
              <h3 style="font-size:22px">Departing Today</h3>
              <span class="tag occ">${departing.length} due out</span>
            </div>
            <div class="list-rows">
              ${departing.map(b => `
                <div class="list-item">
                  <div class="avatar">${esc((b.g || "?")[0])}</div>
                  <div class="item-main">
                    <strong>${esc(b.g)}</strong>
                    <small>Room ${esc(b.room)} · Balance ${fmtMoney(bookingDue(b))}</small>
                  </div>
                  <button class="btn sm ghost" type="button" data-action="folio" data-id="${esc(b.id)}">Open Folio</button>
                </div>
              `).join("") || '<div class="empty-state">No departures scheduled for today.</div>'}
            </div>
          </div>
        </div>
      `;
    },

    rooms() {
      const filters = [["all", "All"], ["ready", "Ready"], ["occ", "Occupied"], ["clean", "Cleaning"], ["out", "Out of Service"]];
      const list = S.rooms.filter(r => S.roomFilter === "all" || r.s === S.roomFilter);
      const statusLabels = { ready: "Ready", occ: "Occupied", clean: "Cleaning", out: "Out of Service" };
      return `
        <div class="row" style="margin-bottom:16px;flex-wrap:wrap">
          <div class="chips">
            ${filters.map(([k, l]) => `<button class="chip ${S.roomFilter === k ? "on" : ""}" type="button" data-room-filter="${k}">${l}</button>`).join("")}
          </div>
          <button class="btn sm" type="button" data-action="room-new">+ Add Chamber</button>
        </div>
        <div class="grid g4">
          ${list.map(r => {
            const stay = S.bookings.find(b => String(b.room) === String(r.n) && b.st === "in");
            return `
              <div class="card room-card" data-action="room-edit" data-room="${esc(r.n)}">
                <div class="row">
                  <span class="room-num">${esc(r.n)}</span>
                  <span class="tag ${esc(r.s)}">${statusLabels[r.s] || r.s}</span>
                </div>
                <div style="font-weight:500">${esc(r.t)}</div>
                <div class="room-rate">${fmtMoney(r.r)} / night</div>
                <div class="dim" style="margin-top:4px;min-height:18px">${stay ? "Guest: " + esc(stay.g) : "Available for assignment"}</div>
              </div>
            `;
          }).join("") || '<div class="card empty-state" style="grid-column:1/-1">No chambers match this filter.</div>'}
        </div>
      `;
    },

    stays() {
      const filters = [
        ["all", "All"],
        ["res", "Arriving"],
        ["in", "In House"],
        ["done", "Departed"],
        ["cal", "14-Day Planner"],
        ["cancelled", "Cancelled (" + S.cancelled.length + ")"]
      ];
      const header = `
        <div class="row" style="margin-bottom:16px;flex-wrap:wrap">
          <div class="chips">
            ${filters.map(([k, l]) => `<button class="chip ${S.stayFilter === k ? "on" : ""}" type="button" data-stay-filter="${k}">${l}</button>`).join("")}
          </div>
          <button class="btn sm" type="button" data-action="new-booking">+ New Reservation</button>
        </div>
      `;

      if (S.stayFilter === "cal") {
        const days = Array.from({ length: 14 }, (_, i) => S.calOffset + i);
        const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        return header + `
          <div class="card">
            <div class="row" style="margin-bottom:14px;flex-wrap:wrap">
              <div>
                <h3 style="font-size:22px">14-Day Room Planner</h3>
                <div class="dim">${fmtDate(S.calOffset)} — ${fmtDate(S.calOffset + 13)} · Click an occupied cell for folio, reserved cell to check in, or empty cell to book</div>
              </div>
              <div class="row-wrap">
                <button class="btn sm ghost" type="button" data-action="cal-shift" data-delta="-7">← Earlier</button>
                <button class="btn sm ghost" type="button" data-action="cal-shift" data-delta="0">Today</button>
                <button class="btn sm ghost" type="button" data-action="cal-shift" data-delta="7">Later →</button>
              </div>
            </div>
            <div class="planner-wrap">
              <table class="planner-table">
                <thead>
                  <tr>
                    <th class="sticky-col">Chamber</th>
                    ${days.map(d => {
                      const dt = dateAtOffset(d);
                      return `<th><span>${dayNames[dt.getUTCDay()]}</span><strong>${dt.getUTCDate()}</strong></th>`;
                    }).join("")}
                  </tr>
                </thead>
                <tbody>
                  ${S.rooms.map(r => `
                    <tr>
                      <th class="sticky-col"><strong>${esc(r.n)}</strong><div class="dim">${esc(r.t)}</div></th>
                      ${days.map(d => {
                        const b = S.bookings.find(x => String(x.room) === String(r.n) && x.st !== "done" && Number(x.in) <= d && d < Number(x.out));
                        if (!b && r.s === "out") return `<td class="out-cell" aria-label="Room ${esc(r.n)} out of service" title="Room ${esc(r.n)} is out of service"></td>`;
                        if (!b) return `<td class="empty-cell" data-action="new-booking" data-room="${esc(r.n)}" data-day="${d}" title="Book Room ${esc(r.n)} on ${fmtDate(d)}"></td>`;
                        const cls = b.st === "in" ? "cell-in" : "cell-res";
                        const act = b.st === "in" ? "folio" : "checkin";
                        return `<td class="${cls}" data-action="${act}" data-id="${esc(b.id)}" title="${esc(b.g)} (${b.st === "in" ? "In House" : "Reserved"})"><span class="planner-cell-lbl">${esc(b.g.split(" ")[0])}</span></td>`;
                      }).join("")}
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }

      if (S.stayFilter === "cancelled") {
        return header + `
          <div class="card">
            <h3 style="font-size:22px;margin-bottom:4px">Cancelled Reservations &amp; Refund Accounting</h3>
            <div class="dim" style="margin-bottom:14px">Refunds are never issued automatically. Commit balanced refund/retention journal entries manually after verifying bank transfer.</div>
            <div class="list-rows">
              ${S.cancelled.map((c, idx) => `
                <div class="list-item" style="flex-wrap:wrap">
                  <div class="item-main">
                    <strong>${esc(c.g)} · Room ${esc(c.room)}</strong>
                    <small>${fmtDate(c.in)} – ${fmtDate(c.out)} · Paid ${fmtMoney(c.originalPaid)} · Cancelled ${fmtDateFull(c.cancelledAt)}</small>
                    <small style="color:var(--gold);font-weight:600">${esc(c.refundStatus)}</small>
                  </div>
                  <button class="btn sm ghost" type="button" data-action="manage-refund" data-idx="${idx}">Manage Refund / Journal</button>
                </div>
              `).join("") || '<div class="empty-state">No cancelled bookings recorded.</div>'}
            </div>
          </div>
        `;
      }

      const list = sortBookingsNewestFirst(S.bookings.filter(b => S.stayFilter === "all" || b.st === S.stayFilter));
      return header + `
        <div class="grid g2">
          ${list.map(b => {
            const r = getRoom(b.room) || { t: "Suite" };
            const g = getGuest(b.g);
            const due = bookingDue(b);
            const occupantRecords = (b.oc && b.oc.length) ? b.oc : (g?.occ || []);
            const vehicleRecords = (b.veh && b.veh.length) ? b.veh : (g?.veh || []);
            const statusMap = { in: ["occ", "In House"], res: ["clean", "Arriving"], done: ["ready", "Departed"] };
            const [tagCls, tagLbl] = statusMap[b.st] || ["occ", b.st];
            return `
              <div class="card stack" style="gap:12px">
                <div class="row" style="align-items:flex-start">
                  <div>
                    <h3 style="font-size:23px">${esc(b.g)}</h3>
                    <div class="muted">Room ${esc(b.room)} · ${esc(r.t)} · ${nightsOf(b)} night${nightsOf(b) > 1 ? "s" : ""}</div>
                    <div class="dim" style="margin-top:2px">${fmtDate(b.in)} (${esc(b.checkInTime || "14:00")}) → ${fmtDate(b.out)} (${esc(b.checkOutTime || "11:00")})</div>
                    <div class="dim" style="margin-top:3px">${occupantRecords.length} additional occupant(s) · ${vehicleRecords.length} vehicle(s)</div>
                    ${(occupantRecords.length || vehicleRecords.length) ? `<div class="dim" style="margin-top:3px">${occupantRecords.length ? "Occupants: " + esc(occupantRecords.map(x => x.n).filter(Boolean).join(", ")) : ""}${occupantRecords.length && vehicleRecords.length ? " · " : ""}${vehicleRecords.length ? "Vehicles: " + esc(vehicleRecords.map(x => [x.ty, x.reg].filter(Boolean).join(" ")).join(", ")) : ""}</div>` : ""}
                  </div>
                  <span class="tag ${tagCls}">${tagLbl}</span>
                </div>
                <div class="row" style="padding:10px 12px;border-radius:10px;background:var(--bg-input)">
                  <div><span class="dim">Total</span> <strong style="margin-left:4px">${fmtMoney(bookingTotal(b))}</strong></div>
                  <div><span class="dim">Paid</span> <strong style="margin-left:4px;color:var(--emerald)">${fmtMoney(bookingPaid(b))}</strong></div>
                  <div><span class="dim">Balance</span> <strong style="margin-left:4px;color:${due > 0 ? "var(--gold)" : "var(--emerald)"}">${fmtMoney(due)}</strong></div>
                </div>
                <div class="row" style="flex-wrap:wrap">
                  <span class="tag ${idComplete(g) ? "ready" : "out"}">${idComplete(g) ? "ID Verified" : "ID Incomplete"}</span>
                  <div class="row-wrap">
                    ${g && g.ph ? `<a class="btn xs subtle" href="tel:${esc(g.ph.replace(/[^\d+]/g, ""))}">Call</a>` : ""}
                    ${b.st === "res" ? `
                      <button class="btn xs ghost" type="button" data-action="extend-stay" data-id="${esc(b.id)}">Dates</button>
                      <button class="btn xs danger" type="button" data-action="cancel-booking" data-id="${esc(b.id)}">Cancel</button>
                      <button class="btn xs" type="button" data-action="checkin" data-id="${esc(b.id)}">Check In</button>
                    ` : b.st === "in" ? `
                      <button class="btn xs ghost" type="button" data-action="extend-stay" data-id="${esc(b.id)}">Extend</button>
                      <button class="btn xs ghost" type="button" data-action="folio" data-id="${esc(b.id)}">Folio</button>
                      <button class="btn xs" type="button" data-action="checkout" data-id="${esc(b.id)}">Check Out</button>
                    ` : `
                      <button class="btn xs ghost" type="button" data-action="invoice" data-id="${esc(b.id)}">Invoice</button>
                    `}
                  </div>
                </div>
              </div>
            `;
          }).join("") || '<div class="card empty-state" style="grid-column:1/-1">No stays match this view.</div>'}
        </div>
      `;
    },

    dining() {
      const cats = Object.keys(S.menu);
      if (!cats.includes(S.activeCat)) S.activeCat = cats[0] || "Mains";
      const table = S.tables.find(t => Number(t.n) === Number(S.activeTable)) || S.tables[0];
      const ticketTotal = (table?.o || []).reduce((sum, line) => sum + (Number(line.unit) || 0) * (Number(line.qty) || 0), 0);
      const inHouse = S.bookings.filter(b => b.st === "in");
      const sellable = S.inventory.filter(x => x.sellable && Number(x.price) > 0 && Number(x.q) > 0);

      return `
        <div class="row" style="margin-bottom:14px;flex-wrap:wrap">
          <div>
            <div class="dim">${esc(S.restaurant.name)} · Independent Restaurant Ledger</div>
          </div>
          <div class="row-wrap">
            <button class="btn sm ghost" type="button" data-action="dining-add-table">+ Table</button>
            <button class="btn sm ghost" type="button" data-action="dining-edit-table" data-table="${table.n}">Edit Table ${table.n}</button>
            <button class="chip ${S.editMenu ? "on" : ""}" type="button" data-action="dining-toggle-edit">${S.editMenu ? "Done Editing Menu" : "Edit Menu"}</button>
          </div>
        </div>

        <div class="card" style="margin-bottom:16px">
          <div class="table-grid">
            ${S.tables.map(t => {
              const sum = (t.o || []).reduce((a, x) => a + x.unit * x.qty, 0);
              return `
                <button class="table-tile ${t.n === table.n ? "selected" : ""} ${sum > 0 ? "has-order" : ""}" type="button" data-action="dining-select-table" data-table="${t.n}">
                  <strong>T${t.n}</strong>
                  <small>${sum > 0 ? fmtMoney(sum) : t.s + " seats"}</small>
                </button>
              `;
            }).join("")}
          </div>
        </div>

        <div class="grid g2-wide">
          <div class="stack">
            <div class="card">
              <div class="row" style="margin-bottom:12px;flex-wrap:wrap">
                <div class="chips">
                  ${cats.map(c => `<button class="chip ${c === S.activeCat ? "on" : ""}" type="button" data-action="dining-cat" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
                  ${S.editMenu ? '<button class="chip" type="button" data-action="dining-add-cat">+ Category</button>' : ""}
                </div>
                ${S.editMenu ? '<button class="btn sm" type="button" data-action="dining-add-dish">+ Add Dish</button>' : ""}
              </div>
              <div>
                ${(S.menu[S.activeCat] || []).map((dish, idx) => `
                  <div class="menu-row">
                    <button class="menu-tap" type="button" data-action="dining-add-item" data-cat="${esc(S.activeCat)}" data-idx="${idx}">
                      <div>
                        <strong>${esc(dish.name)}</strong>
                        <div class="dim">${esc(dish.desc || "")}</div>
                      </div>
                      <span class="price">${fmtMoney(dish.price)}</span>
                    </button>
                    ${S.editMenu ? `<button class="btn xs danger" type="button" data-action="dining-del-dish" data-cat="${esc(S.activeCat)}" data-idx="${idx}">Remove</button>` : ""}
                  </div>
                `).join("") || '<div class="empty-state">No dishes in this category yet.</div>'}
              </div>
            </div>

            ${sellable.length ? `
              <div class="card">
                <h3 style="font-size:20px;margin-bottom:4px">Retail &amp; Minibar Stock</h3>
                <div class="dim" style="margin-bottom:10px">Adding an item deducts from inventory automatically.</div>
                ${sellable.map(item => `
                  <div class="menu-row">
                    <button class="menu-tap" type="button" data-action="dining-sell-stock" data-name="${esc(item.n)}">
                      <div><strong>${esc(item.n)}</strong><div class="dim">${item.q} in stock</div></div>
                      <span class="price">${fmtMoney(item.price)}</span>
                    </button>
                  </div>
                `).join("")}
              </div>
            ` : ""}
          </div>

          <div class="stack">
            <div class="card">
              <div class="row" style="margin-bottom:12px">
                <h3 style="font-size:24px">Table ${table.n} Ticket</h3>
                <span style="font:600 26px var(--serif);color:var(--gold)">${fmtMoney(ticketTotal)}</span>
              </div>
              <div class="list-rows">
                ${(table.o || []).map((line, i) => `
                  <div class="list-item">
                    <div class="item-main">
                      <strong>${esc(line.name)}</strong>
                      <small>${fmtMoney(line.unit)} × ${line.qty} = ${fmtMoney(line.unit * line.qty)}</small>
                    </div>
                    <div class="row-wrap">
                      <button class="btn xs subtle" type="button" data-action="dining-qty" data-idx="${i}" data-delta="-1">−</button>
                      <span style="min-width:20px;text-align:center;font-weight:600">${line.qty}</span>
                      <button class="btn xs subtle" type="button" data-action="dining-qty" data-idx="${i}" data-delta="1">+</button>
                    </div>
                  </div>
                `).join("") || '<div class="empty-state">Tap any dish to add it to Table ' + table.n + '.</div>'}
              </div>
              ${table.o.length ? `
                <div class="grid g2" style="margin-top:16px">
                  <button class="btn ghost full" type="button" data-action="dining-to-room">Charge to Room</button>
                  <button class="btn full" type="button" data-action="dining-upi-settle">Collect via Aurelia UPI</button>
                  <button class="btn full" style="grid-column:1/-1" type="button" data-action="dining-manual-settle">Cash / Bank (card gateway not configured) Transfer</button>
                </div>
              ` : ""}
            </div>

            <div class="card">
              <h3 style="font-size:19px;margin-bottom:8px">Customer &amp; Room Link</h3>
              <label class="fld">
                <span>Link Occupied Room (auto-fills guest)</span>
                <select id="dining-room-link" data-action="dining-link-room">
                  <option value="">Walk-in / Independent Restaurant Bill</option>
                  ${inHouse.map(b => `<option value="${esc(b.room)}" ${String(table.room) === String(b.room) ? "selected" : ""}>Room ${esc(b.room)} · ${esc(b.g)}</option>`).join("")}
                </select>
              </label>
              <label class="fld"><span>Customer Name</span><input id="dining-guest-name" value="${esc(table.guest || "")}" placeholder="Walk-in guest name"></label>
              <label class="fld"><span>Phone Number</span><input id="dining-guest-phone" type="tel" value="${esc(table.phone || "")}" placeholder="+91 ..."></label>
              <button class="btn sm ghost" type="button" data-action="dining-save-meta">Save Ticket Details</button>
            </div>

            <div class="card">
              <h3 style="font-size:19px;margin-bottom:8px">Settled Dining Bills (${S.sales.length})</h3>
              <div class="list-rows">
                ${S.sales.slice().reverse().slice(0, 6).map(s => `
                  <div class="list-item">
                    <div class="item-main">
                      <strong>${esc(s.guest || "Walk-in")} · ${fmtMoney(s.a)}</strong>
                      <small>${esc(s.id)} · T${esc(s.t)} · ${esc(s.m)}</small>
                    </div>
                    <button class="btn xs ghost" type="button" data-action="rest-receipt" data-sale="${esc(s.id)}">Receipt</button>
                  </div>
                `).join("") || '<div class="dim">No settled bills yet.</div>'}
              </div>
            </div>
          </div>
        </div>
      `;
    },

    upi() {
      window.AureliaPmsContext?.importLegacyAlerts?.();
      // The payment module owns its open-balance list. Do not render a second,
      // differently styled copy in the PMS shell.
      return `
        <div id="aurelia-upi-root" class="pms-upi-content">
          ${window.AureliaUPI
            ? window.AureliaUPI.render(window.AureliaPmsContext)
            : '<section class="card"><h3>Aurelia UPI is loading</h3><p class="dim">Encrypted payment storage and the notification observer are initializing.</p></section>'}
        </div>
      `;
    },

    guests() {
      return `
        <div class="row" style="margin-bottom:16px;flex-wrap:wrap">
          <div class="dim">${S.guests.length} registered guest profiles</div>
          <button class="btn sm" type="button" data-action="guest-new">+ Add Guest</button>
        </div>
        <div class="grid g2">
          ${S.guests.map((g, idx) => {
            const stayCount = S.bookings.filter(b => b.g === g.n).length;
            const occupantNames = (g.occ || []).map(x => x.n).filter(Boolean).join(", ");
            const vehicleNames = (g.veh || []).map(x => [x.ty, x.reg].filter(Boolean).join(" ")).filter(Boolean).join(", ");
            return `
              <div class="card stack" style="gap:10px">
                <div class="row">
                  <div class="row" style="justify-content:flex-start">
                    <div class="avatar">${esc((g.n || "?")[0])}</div>
                    <div>
                      <strong style="font-size:15px">${esc(g.n)}</strong>
                      <div class="dim">${esc(g.ph || "No phone")} · ${esc(g.em || "No email")}</div>
                    </div>
                  </div>
                  <span class="tag ${idComplete(g) ? "ready" : "out"}">${idComplete(g) ? esc(g.idt) : "ID Missing"}</span>
                </div>
                <div class="dim">${stayCount} stay(s) · ${(g.occ || []).length} occupant(s) · ${(g.veh || []).length} vehicle(s)</div>
                ${occupantNames ? `<div class="dim">Occupants: ${esc(occupantNames)}</div>` : ""}
                ${vehicleNames ? `<div class="dim">Vehicles: ${esc(vehicleNames)}</div>` : ""}
                <div class="row">
                  <div class="row-wrap">
                    <button class="btn xs ghost" type="button" data-action="guest-whatsapp" data-phone="${esc(g.ph || "")}" data-name="${esc(g.n || "")}">WhatsApp</button>
                    <button class="btn xs ghost" type="button" data-action="guest-edit" data-idx="${idx}">Edit</button>
                    <button class="btn xs" type="button" data-action="new-booking" data-guest="${esc(g.n)}">Book</button>
                  </div>
                </div>
              </div>
            `;
          }).join("") || '<div class="card empty-state" style="grid-column:1/-1">No guest profiles yet.</div>'}
        </div>
      `;
    },

    hk() {
      const nonOcc = S.rooms.filter(r => r.s !== "occ");
      return `
        <div class="card">
          <div class="row" style="margin-bottom:12px">
            <div>
              <h3 style="font-size:22px">Housekeeping Queue</h3>
              <div class="dim">Release cleaned chambers or place suites out of service</div>
            </div>
            <span class="tag clean">${S.rooms.filter(r => r.s === "clean").length} need cleaning</span>
          </div>
          <div class="list-rows">
            ${nonOcc.map(r => `
              <div class="list-item" style="flex-wrap:wrap">
                <div class="item-main">
                  <strong>Room ${esc(r.n)} · ${esc(r.t)}</strong>
                  <small>${fmtMoney(r.r)} / night</small>
                </div>
                <div class="row-wrap">
                  <span class="tag ${esc(r.s)}">${{ ready: "Ready", clean: "Cleaning", out: "Out of Service" }[r.s]}</span>
                  ${r.s === "ready"
                    ? `<button class="btn xs ghost" type="button" data-action="hk-status" data-room="${esc(r.n)}" data-status="clean">Mark Cleaning</button>`
                    : `<button class="btn xs emerald" type="button" data-action="hk-status" data-room="${esc(r.n)}" data-status="ready">Release Ready</button>`}
                  ${r.s !== "out"
                    ? `<button class="btn xs danger" type="button" data-action="hk-status" data-room="${esc(r.n)}" data-status="out">Out of Service</button>`
                    : ""}
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    },

    inv() {
      return `
        <div class="row" style="margin-bottom:16px">
          <div class="dim">${S.inventory.length} tracked stock items</div>
          <button class="btn sm" type="button" data-action="inv-new">+ Add Stock Item</button>
        </div>
        <div class="grid g2" style="margin-bottom:16px">
          ${S.inventory.map((x, idx) => {
            const low = Number(x.q) <= Number(x.ro);
            const pct = Math.min(100, Math.round((x.q / Math.max(1, x.ro * 2)) * 100));
            return `
              <div class="card">
                <div class="row">
                  <h3 style="font-size:21px">${esc(x.n)}</h3>
                  ${low ? '<span class="tag out">Low Stock</span>' : '<span class="tag ready">Healthy</span>'}
                </div>
                <div class="muted" style="margin-top:4px">${x.q} in stock · Reorder at ${x.ro} · Value ${fmtMoney(x.q * x.u)}</div>
                <div class="dim">${x.sellable ? "Sellable in Dining POS at " + fmtMoney(x.price) : "Internal housekeeping / kitchen stock"}</div>
                <div class="bar"><i style="width:${pct}%"></i></div>
                <div class="row-wrap" style="margin-top:12px">
                  <button class="btn xs emerald" type="button" data-action="inv-adjust" data-idx="${idx}" data-dir="1">+ Purchase</button>
                  <button class="btn xs ghost" type="button" data-action="inv-adjust" data-idx="${idx}" data-dir="-1">− Issue</button>
                  <button class="btn xs danger" type="button" data-action="inv-del" data-idx="${idx}">Remove</button>
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="card">
          <h3 style="font-size:20px;margin-bottom:8px">Stock Movement Ledger</h3>
          <div class="list-rows">
            ${S.stockLedger.slice(0, 15).map(l => `
              <div class="list-item">
                <div class="item-main"><strong>${esc(l.item)}</strong><small>${esc(l.note)} · ${fmtDateTime(l.at)}</small></div>
                <span class="tag ${l.delta > 0 ? "ready" : "clean"}">${l.delta > 0 ? "+" : ""}${l.delta}</span>
              </div>
            `).join("") || '<div class="empty-state">No stock movements recorded yet.</div>'}
          </div>
        </div>
      `;
    },

    exp() {
      const activeTotal = S.expenses.filter(e => !e.v).reduce((s, e) => s + (Number(e.a) || 0), 0);
      return `
        <div class="row" style="margin-bottom:16px">
          <div><div class="dim">Active Operating Expenses</div><div style="font:600 28px var(--serif);color:var(--gold)">${fmtMoney(activeTotal)}</div></div>
          <button class="btn sm" type="button" data-action="exp-new">+ Record Expense</button>
        </div>
        <div class="card">
          <div class="list-rows">
            ${S.expenses.map(e => `
              <div class="list-item" style="${e.v ? "opacity:.45;text-decoration:line-through" : ""}">
                <div class="item-main">
                  <strong>${esc(e.t)}</strong>
                  <small>${esc(e.c)} · ${fmtDateFull(e.at)}${e.v ? " · Voided" : ""}</small>
                </div>
                <div class="row-wrap">
                  <strong>${fmtMoney(e.a)}</strong>
                  ${!e.v ? `<button class="btn xs danger" type="button" data-action="exp-void" data-id="${esc(e.id)}">Void</button>` : ""}
                </div>
              </div>
            `).join("") || '<div class="empty-state">No expenses recorded.</div>'}
          </div>
        </div>
      `;
    },

    rep() {
      const m = computeFinancials();
      return `
        <div class="grid g4" style="margin-bottom:16px">
          <div class="card kpi-card"><div class="kpi-label">Total Revenue</div><div class="kpi-value kpi-accent">${fmtMoney(m.totalRevenue)}</div><div class="kpi-sub">Rooms, dining &amp; extras</div></div>
          <div class="card kpi-card"><div class="kpi-label">Active Expenses</div><div class="kpi-value">${fmtMoney(m.expenses)}</div><div class="kpi-sub">Operating outflows</div></div>
          <div class="card kpi-card"><div class="kpi-label">Operating Profit</div><div class="kpi-value" style="color:${m.profit >= 0 ? "var(--emerald)" : "var(--crimson)"}">${fmtMoney(m.profit)}</div><div class="kpi-sub">Before tax &amp; depreciation</div></div>
          <div class="card kpi-card"><div class="kpi-label">Guest Receivables</div><div class="kpi-value">${fmtMoney(m.receivables)}</div><div class="kpi-sub">Unsettled folio balances</div></div>
        </div>

        <div class="grid g2" style="margin-bottom:16px">
          <div class="card">
            <h3 style="font-size:21px;margin-bottom:10px">Revenue Mix</h3>
            <div class="chart-box-sm"><canvas id="rep-donut-chart"></canvas></div>
          </div>
          <div class="card">
            <div class="row" style="margin-bottom:10px">
              <h3 style="font-size:21px">Management Export</h3>
              <span class="tag sky">CSV Ready</span>
            </div>
            <p class="muted" style="margin:0 0 14px">Export structured operational Profit &amp; Loss, provisional Balance Sheet schedule, or the double-entry Cancellation Journal for your Chartered Accountant.</p>
            <div class="stack">
              <button class="btn sm" type="button" data-action="export-csv" data-kind="pl">Export Profit &amp; Loss (CSV)</button>
              <button class="btn sm ghost" type="button" data-action="export-csv" data-kind="bs">Export Balance Sheet Schedule (CSV)</button>
              <button class="btn sm ghost" type="button" data-action="export-csv" data-kind="journal">Export Cancellation Journal (CSV)</button>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="row" style="margin-bottom:14px;flex-wrap:wrap">
            <h3 style="font-size:22px">Financial Control</h3>
            <div class="chips">
              <button class="chip ${S.finTab === "pl" ? "on" : ""}" type="button" data-fin-tab="pl">Profit &amp; Loss</button>
              <button class="chip ${S.finTab === "bs" ? "on" : ""}" type="button" data-fin-tab="bs">Balance Sheet</button>
              <button class="chip ${S.finTab === "journal" ? "on" : ""}" type="button" data-fin-tab="journal">Cancellation Journal</button>
            </div>
          </div>
          ${S.finTab === "pl" ? `
            <div class="data-table-wrap">
              <table class="data-table">
                <thead><tr><th>Particulars</th><th class="num">Amount (${esc(cur())})</th></tr></thead>
                <tbody>
                  <tr><td>Room Revenue (Active &amp; Past Stays)</td><td class="num">${fmtMoney(m.rooms)}</td></tr>
                  <tr><td>Dining &amp; Restaurant Revenue</td><td class="num">${fmtMoney(m.dining)}</td></tr>
                  <tr><td>Extras &amp; Ancillary Services</td><td class="num">${fmtMoney(m.extras)}</td></tr>
                  <tr><td>Cancellation Retention Revenue</td><td class="num">${fmtMoney(m.retention)}</td></tr>
                  <tr><td>Less: Guest Discounts</td><td class="num" style="color:var(--crimson)">−${fmtMoney(m.discounts)}</td></tr>
                  <tr class="total-row"><td>Total Recorded Revenue</td><td class="num">${fmtMoney(m.totalRevenue)}</td></tr>
                  <tr><td>Less: Operating Expenses</td><td class="num" style="color:var(--crimson)">−${fmtMoney(m.expenses)}</td></tr>
                  <tr class="total-row"><td>Estimated Operating Profit / (Loss)</td><td class="num">${fmtMoney(m.profit)}</td></tr>
                </tbody>
              </table>
            </div>
          ` : S.finTab === "bs" ? `
            <div class="data-table-wrap">
              <table class="data-table">
                <thead><tr><th>Provisional Schedule Line</th><th class="num">Amount (${esc(cur())})</th></tr></thead>
                <tbody>
                  <tr><td>Recorded Collections (Cash / Bank Proxy)</td><td class="num">${fmtMoney(m.collected)}</td></tr>
                  <tr><td>Guest Receivables (Open Folios)</td><td class="num">${fmtMoney(m.receivables)}</td></tr>
                  <tr><td>Inventory Valuation at Cost</td><td class="num">${fmtMoney(m.stockVal)}</td></tr>
                  <tr class="total-row"><td>Total Provisional Current Assets</td><td class="num">${fmtMoney(m.collected + m.receivables + m.stockVal)}</td></tr>
                  <tr><td>Refunds Payable Liability (Journaled)</td><td class="num">${fmtMoney(m.refundsPayable)}</td></tr>
                </tbody>
              </table>
            </div>
          ` : `
            <div class="data-table-wrap">
              <table class="data-table">
                <thead><tr><th>Date</th><th>Reference</th><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
                <tbody>
                  ${S.financialLedger.slice().reverse().flatMap(e => e.lines.map(l => `
                    <tr>
                      <td>${fmtDateFull(e.at)}</td>
                      <td>${esc(e.ref)}</td>
                      <td>${esc(l.account)}</td>
                      <td class="num">${l.debit ? fmtMoney(l.debit) : "—"}</td>
                      <td class="num">${l.credit ? fmtMoney(l.credit) : "—"}</td>
                    </tr>
                  `)).join("") || '<tr><td colspan="5" class="empty-state">No cancellation journal entries committed yet.</td></tr>'}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;
    },

    aud() {
      return `
        <div class="card">
          <div class="row" style="margin-bottom:10px">
            <h3 style="font-size:22px">Audit Log</h3>
            <span class="dim">${S.audit.length} recorded events</span>
          </div>
          <div class="list-rows">
            ${S.audit.map(a => `
              <div class="list-item">
                <div class="item-main"><strong>${esc(a.a)}</strong><small>${esc(a.d)}</small></div>
                <span class="dim">${fmtDateTime(a.at)}</span>
              </div>
            `).join("") || '<div class="empty-state">Actions you take will be logged here.</div>'}
          </div>
        </div>
      `;
    },

    set() {
      const s = S.settings;
      const r = S.restaurant;
      return `
        <div class="grid g2">
          <div class="card">
            <h3 style="font-size:22px;margin-bottom:4px">Property Identity</h3>
            <div class="dim" style="margin-bottom:14px">Appears across the dashboard, folios, and printed invoices.</div>
            <label class="fld"><span>Business Name</span><input id="set-name" value="${esc(s.name)}"></label>
            <label class="fld"><span>Tagline</span><input id="set-tag" value="${esc(s.tag)}"></label>
            <div class="grid g2">
              <label class="fld"><span>Phone</span><input id="set-phone" value="${esc(s.phone)}"></label>
              <label class="fld"><span>GSTIN / Tax ID</span><input id="set-tax" value="${esc(s.tax)}"></label>
            </div>
            <label class="fld"><span>Address</span><input id="set-addr" value="${esc(s.addr)}"></label>
            <label class="fld"><span>Property branding logo · PNG, JPEG or WebP (max 5 MB)</span><input id="set-logo" type="file" accept="image/png,image/jpeg,image/webp"></label>
            <div class="property-logo-preview" id="set-logo-preview">${propertyLogoMarkup("property-logo-preview-image") || '<span class="dim">No property logo uploaded.</span>'}</div>
            ${S.settings.logoDataUrl ? '<button class="btn xs ghost" type="button" data-action="clear-property-logo">Remove property logo</button>' : ""}
            <div class="grid g2">
              <label class="fld"><span>Aurelia UPI ID (VPA)</span><input id="set-upi" value="${esc(s.upi)}" placeholder="property@bank"></label>
              <label class="fld"><span>Included GST (%)</span><input id="set-gst" type="number" min="0" max="50" value="${Number(s.gst) || 0}"></label>
            </div>
            <div class="grid g2">
              <label class="fld"><span>Standard Check-In</span><input id="set-cin" type="time" value="${esc(s.checkInTime || "14:00")}"></label>
              <label class="fld"><span>Standard Check-Out</span><input id="set-cout" type="time" value="${esc(s.checkOutTime || "11:00")}"></label>
            </div>
            <button class="btn full" type="button" data-action="save-settings">Save Property Identity</button>
          </div>

          <div class="stack">
            <div class="card">
              <h3 style="font-size:22px;margin-bottom:4px">Restaurant Identity</h3>
              <div class="dim" style="margin-bottom:12px">Independent dining invoices &amp; walk-in receipts.</div>
              <label class="fld"><span>Restaurant Name</span><input id="rset-name" value="${esc(r.name)}"></label>
              <label class="fld"><span>Restaurant Phone</span><input id="rset-phone" value="${esc(r.phone)}"></label>
              <label class="fld"><span>Restaurant Address</span><input id="rset-addr" value="${esc(r.addr)}"></label>
              <button class="btn sm ghost" type="button" data-action="save-rest-settings">Save Restaurant Identity</button>
            </div>

            <div class="card">
              <h3 style="font-size:22px;margin-bottom:8px">Guest Payment Methods</h3>
              <div class="list-rows">
                <div class="list-item"><div class="item-main"><strong>Aurelia UPI · QR &amp; guest payment request</strong><small>Exact INR amount, folio-linked session, WhatsApp share and manual receiving-bank verification.</small></div><span class="tag ready">Available</span></div>
                <div class="list-item"><div class="item-main"><strong>Cash</strong><small>Available for every room folio and dining ticket. Staff confirmation is required before posting.</small></div><span class="tag ready">Available</span></div>
                <div class="list-item"><div class="item-main"><strong>Bank transfer</strong><small>Record after verifying the credit in the receiving bank account. UTR/reference is optional.</small></div><span class="tag ready">Available</span></div>
                <div class="list-item"><div class="item-main"><strong>Debit / credit card</strong><small>No POS terminal or online card-acquiring gateway is configured. Card details are never collected by Aurelia.</small></div><span class="tag out">Unavailable</span></div>
              </div>
              <div class="checkout-note" style="margin-top:10px">Never enter or store card number, expiry date, CVV, or PIN in Aurelia. Card payments can be enabled only after a compliant online gateway is selected and integrated.</div>
            </div>

            <div class="card">
              <h3 style="font-size:22px;margin-bottom:8px">Booking API</h3>
              <div class="dim" style="margin-bottom:12px">Optional HTTPS-only feed for guest contact and stay details. Government ID numbers/photos, folio balances, payments and dining sales are excluded.</div>
              <label class="fld"><span>Enable Booking API</span><select id="set-booking-api-enabled"><option value="false" ${S.settings.bookingApiEnabled ? "" : "selected"}>Off</option><option value="true" ${S.settings.bookingApiEnabled ? "selected" : ""}>On</option></select></label>
              <label class="fld"><span>HTTPS API Base URL</span><input id="set-booking-api-url" type="url" value="${esc(S.settings.bookingApiUrl || "")}" placeholder="https://api.example.com/v1"></label>
              <label class="fld"><span>Bearer Token (optional)</span><input id="set-booking-api-key" type="password" autocomplete="off" value="${esc(S.settings.bookingApiKey || "")}" placeholder="Stored only in this device's PMS settings"></label>
              <div class="row-wrap"><label class="check"><input id="set-booking-api-current" type="checkbox" ${S.settings.bookingApiIncludeCurrent !== false ? "checked" : ""}> Include current stays</label><label class="check"><input id="set-booking-api-past" type="checkbox" ${S.settings.bookingApiIncludePast !== false ? "checked" : ""}> Include past stays</label></div>
              <div class="row-wrap"><button class="btn sm ghost" type="button" data-action="booking-api-preview">Preview Safe Feed</button><button class="btn sm ghost" type="button" data-action="booking-api-push">Push to HTTPS API</button></div>
            </div>

            <div class="card">
              <h3 style="font-size:22px;margin-bottom:8px">Operational Safeguards</h3>
              <div class="list-rows">
                <div class="list-item"><div class="item-main"><strong>Room release</strong><small>Housekeeping staff confirms readiness before a room becomes bookable.</small></div><span class="tag amber">Manual</span></div>
                <div class="list-item"><div class="item-main"><strong>UPI settlement</strong><small>Payment links do not confirm receipt. Staff must verify bank credit; UTR entry is optional.</small></div><span class="tag amber">Manual</span></div>
                <div class="list-item"><div class="item-main"><strong>Device records</strong><small>IndexedDB is primary storage; JSON export and validated restore are available.</small></div><span class="tag sky">Local</span></div>
              </div>
              <label class="fld" style="margin-top:12px"><span>Guest Terms (printed on invoices)</span><textarea id="set-terms">${esc(s.terms || "")}</textarea></label>
              <button class="btn sm ghost" type="button" data-action="save-terms">Save Terms</button>
            </div>

            <div class="card">
              <h3 style="font-size:22px;margin-bottom:8px">Backup, Restore &amp; Data Care</h3>
              <div class="row-wrap">
                <button class="btn sm" type="button" data-action="backup-download">Download Verified JSON</button>
                <button class="btn sm ghost" type="button" data-action="backup-device">Create Device Restore Point</button>
                <button class="btn sm ghost" type="button" data-action="backup-folder">Choose Backup Folder</button>
                <button class="btn sm ghost" type="button" data-action="backup-recover">Restore Latest Device Backup</button>
                <label class="btn sm ghost" style="cursor:pointer">Restore JSON<input type="file" accept=".json,application/json" hidden id="restore-json-input"></label>
                <button class="btn sm ghost" type="button" data-action="health-check">Health Check</button>
              </div>
              <div class="checkout-note" style="margin-top:12px">
                Device backup: ${S.deviceBackup?.verified ? "Verified · " + esc(S.deviceBackup.file || "latest restore point") : "No verified native restore point recorded"}.
                ${S.deviceBackup?.folder ? " Backup folder selected." : " Select a device folder to enable managed restore points."}
              </div>
              </div>
            </div>
          </div>
          <div class="card" style="grid-column:1/-1">
            <div class="row" style="margin-bottom:10px;flex-wrap:wrap"><div><h3 style="font-size:22px">Operations &amp; Administration</h3><div class="dim">All secondary PMS functions remain one tap away.</div></div></div>
            <div class="row-wrap">
              <button class="btn sm ghost" type="button" data-nav="guests">Guest Directory</button>
              <button class="btn sm ghost" type="button" data-nav="hk">Housekeeping</button>
              <button class="btn sm ghost" type="button" data-nav="inv">Inventory</button>
              <button class="btn sm ghost" type="button" data-nav="exp">Expenses</button>
              <button class="btn sm ghost" type="button" data-nav="rep">Finance &amp; Reports</button>
              <button class="btn sm ghost" type="button" data-nav="aud">Audit Trail</button>
            </div>
          </div>
        </div>
      `;
    },

    more() {
      const tiles = [
        ["guests", "Guest Directory", "Profiles, IDs, occupants & vehicles", "guests"],
        ["hk", "Housekeeping", "Room cleaning & release queue", "hk"],
        ["inv", "Inventory", "Stock levels, purchases & POS retail", "inv"],
        ["exp", "Expenses", "Operating costs & void tracking", "exp"],
        ["rep", "Finance & Reports", "P&L, balance sheet & CSV exports", "rep"],
        ["aud", "Audit Trail", "Chronological operational log", "aud"],
        ["set", "Settings & Backup", "Property identity, UPI VPA & JSON backup", "set"]
      ];
      return `
        <div class="grid g2">
          ${tiles.map(([k, title, desc, icon]) => `
            <button class="card room-card" type="button" data-nav="${k}" style="text-align:left">
              <div class="row">
                <div class="avatar">${svgIcon(icon)}</div>
                ${getNavBadge(k)}
              </div>
              <h3 style="font-size:21px;margin-top:6px">${esc(title)}</h3>
              <div class="dim">${esc(desc)}</div>
            </button>
          `).join("")}
        </div>
      `;
    }
  };

  function computeFinancials() {
    const amount = value => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
    };
    const activeStays = S.bookings.filter(b => b.st !== "res");
    const rooms = activeStays.reduce((sum, booking) => sum + amount(roomSubtotal(booking)), 0);
    const charges = activeStays.flatMap(booking => Array.isArray(booking.ch) ? booking.ch : []);
    const dinFolio = charges.filter(line => line.c === "din").reduce((sum, line) => sum + amount(line.a), 0);
    const standaloneDiningSales = S.sales.filter(sale => !sale.postedToHotel).reduce((sum, sale) => sum + amount(sale.a), 0);
    const dining = dinFolio + standaloneDiningSales;
    const extras = charges.filter(line => line.c !== "din").reduce((sum, line) => sum + amount(line.a), 0);
    const discounts = activeStays.reduce((sum, booking) => sum + amount(booking.dc), 0);
    const ledgerLines = S.financialLedger.flatMap(entry => Array.isArray(entry.lines) ? entry.lines : []);
    const retention = ledgerLines.filter(line => line.account === "Cancellation Revenue").reduce((sum, line) => sum + amount(line.credit), 0);
    const refundsPayable = ledgerLines.filter(line => line.account === "Refunds Payable Liability").reduce((sum, line) => sum + amount(line.credit) - amount(line.debit), 0);
    const totalRevenue = Math.round((rooms + dining + extras + retention - discounts) * 100) / 100;
    const expenses = S.expenses.filter(expense => !expense.v).reduce((sum, expense) => sum + amount(expense.a), 0);
    const profit = Math.round((totalRevenue - expenses) * 100) / 100;
    // Folio-posted dining sales are already included in bookingPaid; only standalone
    // sales are added here to avoid counting the same collection twice.
    const collected = S.bookings.reduce((sum, booking) => sum + bookingPaid(booking), 0) + standaloneDiningSales;
    const receivables = S.bookings.filter(booking => booking.st === "in").reduce((sum, booking) => sum + amount(bookingDue(booking)), 0);
    const stockVal = S.inventory.reduce((sum, item) => sum + amount(Number(item.q) * Number(item.u)), 0);
    return { rooms, dining, extras, discounts, retention, refundsPayable, totalRevenue, expenses, profit, collected, receivables, stockVal };
  }
  /* Charts */
  function mountCharts() {
    if (revenueChartInst) { revenueChartInst.destroy(); revenueChartInst = null; }
    if (donutChartInst) { donutChartInst.destroy(); donutChartInst = null; }
    if (typeof window.Chart !== "function") {
      const revCanvas = document.getElementById("home-rev-chart");
      if (revCanvas) {
        const values = [...(Array.isArray(S.histRevenue) ? S.histRevenue.slice(-6) : []), Number(S.todayRevenue) || 0].map(value => Number(value) || 0);
        const labels = values.map((_, index) => index === values.length - 1 ? "Today" : fmtDate(index - values.length + 1));
        const max = Math.max(1, ...values.map(value => Math.max(0, value)));
        revCanvas.parentElement.innerHTML = `<div class="chart-fallback">${values.map((v, i) => `<div class="chart-fallback-bar"><strong>${fmtMoney(v)}</strong><i style="height:${Math.max(4, Math.max(0, v) / max * 100)}%"></i><span>${labels[i]}</span></div>`).join("")}</div>`;
      }
      const donutCanvas = document.getElementById("rep-donut-chart");
      if (donutCanvas) {
        const m = computeFinancials();
        const values = [Math.max(0, m.rooms), Math.max(0, m.dining), Math.max(0, m.extras)];
        const total = values.reduce((a, b) => a + b, 0);
        const p1 = total ? values[0] / total * 100 : 0;
        const p2 = total ? (values[0] + values[1]) / total * 100 : 0;
        donutCanvas.parentElement.innerHTML = `<div class="donut-fallback-wrap"><div class="donut-fallback" style="background:conic-gradient(var(--gold) 0 ${p1}%, var(--emerald) ${p1}% ${p2}%, var(--sky) ${p2}% 100%)"><span>${fmtMoney(total)}</span></div><div class="donut-legend"><span><i style="background:var(--gold)"></i>Rooms ${fmtMoney(values[0])}</span><span><i style="background:var(--emerald)"></i>Dining ${fmtMoney(values[1])}</span><span><i style="background:var(--sky)"></i>Extras ${fmtMoney(values[2])}</span></div></div>`;
      }
      return;
    }

    const isLight = S.settings.theme === "light";
    const tickColor = isLight ? "#52665c" : "#9ab0a4";
    const gridColor = isLight ? "rgba(20,61,45,0.08)" : "rgba(223,192,123,0.1)";
    const gold = isLight ? "#1b4d38" : "#dfc07b";

    const revCanvas = document.getElementById("home-rev-chart");
    if (revCanvas) {
      const ctx = revCanvas.getContext("2d");
      const grad = ctx.createLinearGradient(0, 0, 0, 220);
      grad.addColorStop(0, isLight ? "rgba(27,77,56,0.28)" : "rgba(223,192,123,0.34)");
      grad.addColorStop(1, "rgba(223,192,123,0)");
      revenueChartInst = new Chart(ctx, {
        type: "line",
        data: {
          labels: [...(Array.isArray(S.histRevenue) ? S.histRevenue.slice(-6) : []), Number(S.todayRevenue) || 0].map((_, index, values) => index === values.length - 1 ? "Today" : fmtDate(index - values.length + 1)),
          datasets: [{
            label: "Revenue",
            data: [...(Array.isArray(S.histRevenue) ? S.histRevenue.slice(-6) : []), Number(S.todayRevenue) || 0].map(value => Number(value) || 0),
            borderColor: gold,
            backgroundColor: grad,
            fill: true,
            tension: 0.38,
            pointBackgroundColor: gold,
            pointRadius: 4,
            borderWidth: 2.5
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { color: tickColor }, grid: { display: false } },
            y: { ticks: { color: tickColor, callback: v => cur() + (v >= 1000 ? (v / 1000).toFixed(0) + "k" : v) }, grid: { color: gridColor } }
          }
        }
      });
    }

    const donutCanvas = document.getElementById("rep-donut-chart");
    if (donutCanvas) {
      const m = computeFinancials();
      donutChartInst = new Chart(donutCanvas.getContext("2d"), {
        type: "doughnut",
        data: {
          labels: ["Rooms", "Dining", "Extras"],
          datasets: [{
            data: [m.rooms, m.dining, m.extras],
            backgroundColor: [gold, "#3ec48d", "#6ea8fe"],
            borderWidth: 0
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: "66%",
          plugins: { legend: { position: "bottom", labels: { color: tickColor, padding: 14 } } }
        }
      });
    }
  }

  /* Main Render */
  function render() {
    // Render never blocks the UI on a write; callers that commit business mutations
    // must await persistMutation() before showing a success state.
    saveState();
    renderNav();
    const viewFn = VIEWS[S.tab] || VIEWS.home;
    const mainView = document.getElementById("main-view");
    mainView.innerHTML = viewFn();
    renderUpiQrBlocks(mainView);
    mountCharts();
  }

  /* ================= MODALS & FLOWS ================= */
  function openGlobalSearch() {
    openModal("Search Workspace", "Find guests, rooms, or active reservations instantly", `
      <label class="fld"><input id="global-q" placeholder="Type guest name, phone, room number, or ID..." autofocus></label>
      <div id="global-hits" class="list-rows"><div class="dim">Start typing to search across guests and bookings.</div></div>
    `);
    const inp = document.getElementById("global-q");
    inp.addEventListener("input", () => {
      const q = inp.value.trim().toLowerCase();
      const box = document.getElementById("global-hits");
      if (!q) { box.innerHTML = '<div class="dim">Start typing to search across guests and bookings.</div>'; return; }
      const bHits = S.bookings.filter(b => [b.g, b.room, b.iv].some(v => String(v || "").toLowerCase().includes(q)));
      const gHits = S.guests.filter(g => [g.n, g.ph, g.em, g.idn].some(v => String(v || "").toLowerCase().includes(q)));
      if (!bHits.length && !gHits.length) { box.innerHTML = '<div class="empty-state">No matching records found.</div>'; return; }
      box.innerHTML =
        bHits.map(b => `
          <div class="list-item">
            <div class="item-main"><strong>${esc(b.g)} · Room ${esc(b.room)}</strong><small>${fmtDate(b.in)} – ${fmtDate(b.out)} · Balance ${fmtMoney(bookingDue(b))}</small></div>
            <button class="btn xs ghost" type="button" data-action="folio" data-id="${esc(b.id)}">Folio</button>
          </div>
        `).join("") +
        gHits.map(g => {
          const idx = S.guests.indexOf(g);
          return `
            <div class="list-item">
              <div class="item-main"><strong>${esc(g.n)}</strong><small>${esc(g.ph || "No phone")} · ${esc(g.idt)} ${esc(g.idn || "")}</small></div>
              <button class="btn xs ghost" type="button" data-action="guest-edit" data-idx="${idx}">Profile</button>
            </div>
          `;
        }).join("");
    });
  }

  function openAvailabilityModal() {
    const ci = document.getElementById("avail-in")?.value || ymd(0);
    const co = document.getElementById("avail-out")?.value || ymd(2);
    const a = offsetFromYmd(ci), z = offsetFromYmd(co);
    if (z <= a) { toast("Departure date must be after arrival date."); return; }
    const n = z - a;
    const groups = [...new Set(S.rooms.filter(r => r.s !== "out").map(r => r.t))];
    openModal("Available Suites", `${fmtDate(a)} to ${fmtDate(z)} · ${n} night${n > 1 ? "s" : ""}`, `
      <div class="list-rows">
        ${groups.map(t => {
          const all = S.rooms.filter(r => r.t === t && r.s !== "out");
          const free = all.filter(r => isRoomFree(r.n, a, z));
          const rate = all[0] ? all[0].r : 0;
          return `
            <div class="list-item">
              <div class="item-main">
                <strong>${esc(t)}</strong>
                <small>${free.length} of ${all.length} free · ${fmtMoney(rate * n)} total (${fmtMoney(rate)}/night)</small>
              </div>
              ${free.length
                ? `<button class="btn sm" type="button" data-action="new-booking" data-room="${esc(free[0].n)}" data-day="${a}" data-nights="${n}">Reserve</button>`
                : '<span class="tag out">Full</span>'}
            </div>
          `;
        }).join("") || '<div class="empty-state">Add an active room before checking availability.</div>'}
      </div>
    `);
  }

  function bookingOccupantRow(item = {}, index = 0) {
    return `<div class="nb-repeat-row nb-occupant-row">
      <div class="nb-repeat-head"><strong>Occupant ${index + 1}</strong><button class="btn xs danger" type="button" data-action="remove-booking-occupant">Remove</button></div>
      <div class="grid g2">
        <label class="fld"><span>Full Name</span><input data-nb-occ="name" value="${esc(item.n || "")}" placeholder="Occupant name"></label>
        <label class="fld"><span>Relationship</span><input data-nb-occ="rel" value="${esc(item.rel || "")}" placeholder="e.g. Spouse, Child"></label>
        <label class="fld"><span>ID Type</span><select data-nb-occ="idt">${ID_TYPES.map(t => `<option ${item.idt === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <label class="fld"><span>ID Number</span><input data-nb-occ="idn" value="${esc(item.idn || "")}" placeholder="Government ID number"></label>
      </div>
    </div>`;
  }

  function bookingVehicleRow(item = {}, index = 0) {
    return `<div class="nb-repeat-row nb-vehicle-row">
      <div class="nb-repeat-head"><strong>Vehicle ${index + 1}</strong><button class="btn xs danger" type="button" data-action="remove-booking-vehicle">Remove</button></div>
      <div class="grid g2">
        <label class="fld"><span>Vehicle Type</span><input data-nb-veh="type" value="${esc(item.ty || "")}" placeholder="Car, SUV, Bike"></label>
        <label class="fld"><span>Registration Number</span><input data-nb-veh="reg" value="${esc(item.reg || "")}" maxlength="16" autocapitalize="characters" placeholder="MH 12 AB 1234"></label>
      </div>
    </div>`;
  }

  function openNewBookingModal(prefRoom, prefDay, prefNights, prefGuest) {
    const startOff = prefDay != null ? Number(prefDay) : 0;
    const nights = prefNights != null ? Number(prefNights) : 2;
    const gObj = prefGuest ? getGuest(prefGuest) : null;
    const availRooms = S.rooms.filter(r => r.s !== "out" && isRoomFree(r.n, startOff, startOff + nights));
    const occupants = gObj && Array.isArray(gObj.occ) ? gObj.occ : [];
    const vehicles = gObj && Array.isArray(gObj.veh) ? gObj.veh : [];
    openModal("New Reservation", "Create a confirmed stay and link guest identity", `
      <div class="grid g2">
        <label class="fld"><span>Arrival Date</span><input id="nb-in" type="date" value="${ymd(startOff)}"></label>
        <label class="fld"><span>Departure Date</span><input id="nb-out" type="date" value="${ymd(startOff + nights)}"></label>
      </div>
      <div class="grid g2">
        <label class="fld"><span>Check-In Time</span><input id="nb-tin" type="time" value="${esc(S.settings.checkInTime || "14:00")}"></label>
        <label class="fld"><span>Check-Out Time</span><input id="nb-tout" type="time" value="${esc(S.settings.checkOutTime || "11:00")}"></label>
      </div>
      <section class="nb-repeat-section">
        <div class="nb-repeat-section-head"><div><strong>Select Room(s)</strong><div class="dim">Choose one or more available rooms for this lead guest. Each room gets its own folio under one reservation group.</div></div><span class="tag" id="nb-room-count">0 selected</span></div>
        <div class="grid g2" id="nb-room-choices">
          ${availRooms.map((r, i) => `<label class="check-row card card-tight" style="align-items:center;gap:9px"><input class="nb-room-choice" type="checkbox" value="${esc(r.n)}" ${String(r.n) === String(prefRoom) || (!prefRoom && i === 0) ? "checked" : ""}><span><strong>Room ${esc(r.n)}</strong><small>${esc(r.t)} · ${fmtMoney(r.r)}/night</small></span></label>`).join("") || '<div class="empty-state">No active rooms are available for these dates. Change the dates or room status before creating a reservation.</div>'}
        </div>
      </section>
      <label class="fld"><span>Guest Full Name</span><input id="nb-name" value="${esc(gObj ? gObj.n : (prefGuest || ""))}" placeholder="e.g. Siddharth Sharma"></label>
      <div class="grid g2">
        <label class="fld"><span>Phone</span><input id="nb-phone" type="tel" value="${esc(gObj ? gObj.ph : "")}" placeholder="+91 ..."></label>
        <label class="fld"><span>ID Type</span><select id="nb-idt">${ID_TYPES.map(t => `<option ${gObj && gObj.idt === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      </div>
      <label class="fld"><span>Primary Guest Government ID Number</span><input id="nb-idn" value="${esc(gObj ? gObj.idn : "")}" placeholder="Government ID number"></label>
      <section class="nb-repeat-section">
        <div class="nb-repeat-section-head"><div><strong>Advance Paid at Booking</strong><div class="dim">Record only money actually received. The advance will be allocated across selected room folios.</div></div></div>
        <div class="grid g2">
          <label class="fld"><span>Advance Amount (${esc(cur())})</span><input id="nb-advance" type="number" min="0" step="1" value="0" placeholder="0"></label>
          <label class="fld"><span>Payment Method</span><select id="nb-advance-method"><option value="upi">Aurelia UPI · Bank credit verified</option></select></label>
        </div>
        <label class="fld"><span>Payment Reference / UTR / POS Approval (if applicable)</span><input id="nb-advance-reference" maxlength="80" placeholder="UTR, receipt number or POS approval"></label>
        <label class="check-row"><input id="nb-advance-confirm" type="checkbox"><span>I confirm this advance has actually been received and verified.</span></label>
      </section>
      <section class="nb-repeat-section">
        <div class="nb-repeat-section-head"><div><strong>Additional Occupants</strong><div class="dim">Capture each occupant's relationship and government ID.</div></div><button class="btn xs ghost" type="button" data-action="add-booking-occupant">+ Add Occupant</button></div>
        <div id="nb-occupants">${occupants.map((x, i) => bookingOccupantRow(x, i)).join("")}</div>
      </section>
      <section class="nb-repeat-section">
        <div class="nb-repeat-section-head"><div><strong>Vehicles</strong><div class="dim">Vehicle registration is required when a vehicle is added.</div></div><button class="btn xs ghost" type="button" data-action="add-booking-vehicle">+ Add Vehicle</button></div>
        <div id="nb-vehicles">${vehicles.map((x, i) => bookingVehicleRow(x, i)).join("")}</div>
      </section>
      <button class="btn full" type="button" data-action="submit-booking">Confirm Reservation</button>
    `);
    const updateRoomCount = () => {
      const count = document.querySelectorAll(".nb-room-choice:checked").length;
      const badge = document.getElementById("nb-room-count");
      if (badge) badge.textContent = `${count} selected`;
    };
    document.querySelectorAll(".nb-room-choice").forEach(input => input.addEventListener("change", updateRoomCount));
    updateRoomCount();
  }

  function openFolioModal(id) {
    const b = getBooking(id);
    if (!b) return;
    const due = bookingDue(b);
    const total = bookingTotal(b);
    const paid = bookingPaid(b);
    const linkedRooms = b.groupId ? S.bookings.filter(x => x.groupId === b.groupId) : [b];
    openModal(b.g, `Folio · Room ${esc(b.room)} · ${fmtDate(b.in)} → ${fmtDate(b.out)}`, `
      ${linkedRooms.length > 1 ? `<div class="card card-tight" style="margin-bottom:12px"><strong>Shared reservation · ${esc(b.groupId)}</strong><div class="dim">Lead guest: ${esc(b.g)} · Rooms ${linkedRooms.map(x => esc(x.room)).join(", ")}</div><div class="row" style="margin-top:6px"><span>Group advance paid</span><strong style="color:var(--emerald)">${fmtMoney(linkedRooms.reduce((sum, x) => sum + bookingPaid(x), 0))}</strong></div><div class="row"><span>Group balance due</span><strong>${fmtMoney(linkedRooms.reduce((sum, x) => sum + bookingDue(x), 0))}</strong></div></div>` : ""}
      <div class="list-rows" style="margin-bottom:12px">
        <div class="list-item"><div class="item-main"><strong>Room ${esc(b.room)} · ${nightsOf(b)} night(s)</strong></div><strong>${fmtMoney(roomSubtotal(b))}</strong></div>
        ${(b.ch || []).map(c => `<div class="list-item"><div class="item-main"><strong>${esc(c.l)}</strong></div><strong>${fmtMoney(c.a)}</strong></div>`).join("")}
        ${b.dc ? `<div class="list-item"><div class="item-main"><strong>Discount</strong></div><strong style="color:var(--emerald)">−${fmtMoney(b.dc)}</strong></div>` : ""}
        <div class="list-item"><div class="item-main"><strong>Payments Received</strong></div><strong style="color:var(--emerald)">−${fmtMoney(paid)}</strong></div>
        ${(b.pays || []).map(pay => `<div class="list-item"><div class="item-main"><strong>${esc(pay.m || "Payment")}</strong><small>${esc(pay.r || "—")} · ${fmtDateTime(pay.at)}</small></div><strong style="color:var(--emerald)">${fmtMoney(pay.a)}</strong></div>`).join("")}
      </div>

      <div class="row" style="padding:12px 14px;border-radius:12px;background:var(--bg-card-2);margin-bottom:14px">
        <span class="muted">Balance Due</span>
        <span style="font:600 28px var(--serif);color:${due > 0 ? "var(--gold)" : "var(--emerald)"}">${fmtMoney(due)}</span>
      </div>

      ${due > 0
        ? `<div class="grid g2" style="margin-bottom:12px"><button class="btn full" type="button" data-action="upi-create-folio" data-id="${esc(b.id)}">Aurelia UPI · QR & Guest Share</button><button class="btn full ghost" type="button" data-action="folio-manual-payment" data-id="${esc(b.id)}">Cash / Bank (card gateway not configured)</button></div>`
        : `<div class="tag ready" style="margin-bottom:12px">PAID IN FULL</div>`}

      <div class="grid g2" style="margin-bottom:12px">
        <div class="card card-tight">
          <div class="dim" style="margin-bottom:6px">Add Extra Charge</div>
          <div class="stack" style="gap:8px">
            <input id="fol-ch-lbl" placeholder="e.g. Spa, Laundry" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input)">
            <div class="row"><input id="fol-ch-amt" type="number" min="1" placeholder="Amount" style="flex:1;min-width:0;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input)"><button class="btn sm ghost" type="button" data-action="folio-add-charge" data-id="${esc(b.id)}">Add</button></div>
          </div>
        </div>
        <div class="card card-tight">
          <div class="dim" style="margin-bottom:6px">Apply Discount</div>
          <div class="row" style="margin-top:26px">
            <input id="fol-dc-amt" type="number" min="0" value="${Number(b.dc) || 0}" style="flex:1;min-width:0;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input)">
            <button class="btn sm ghost" type="button" data-action="folio-discount" data-id="${esc(b.id)}">Apply</button>
          </div>
        </div>
      </div>

      ${(b.extensionHistory || []).length ? `
        <div class="card card-tight" style="margin-bottom:12px">
          <div class="dim" style="margin-bottom:4px">Stay Extension History</div>
          ${b.extensionHistory.map(e => `<div style="font-size:12.5px">${esc(e.from)} → ${esc(e.to)} (+${e.nights} night, ${fmtMoney(e.added)})</div>`).join("")}
        </div>
      ` : ""}

      <div class="row-wrap">
        <button class="btn sm ghost" type="button" data-action="invoice" data-id="${esc(b.id)}">A4 Invoice</button>
        <button class="btn sm ghost" type="button" data-action="thermal-folio" data-id="${esc(b.id)}">Thermal Receipt</button>
        ${b.st === "in" ? `<button class="btn sm ghost" type="button" data-action="extend-stay" data-id="${esc(b.id)}">Extend Stay</button>` : ""}
        ${b.st === "in" ? `<button class="btn sm emerald" type="button" data-action="checkout" data-id="${esc(b.id)}">Check Out</button>` : ""}
      </div>
    `);
  }

  function openManualPaymentForm(title, subtitle, amount, action, id, allowPartial) {
    openModal(title, subtitle, `
      <label class="fld"><span>Payment Method</span><select id="manual-pay-method"><option value="cash">Cash</option><option value="bank">Bank Transfer</option></select></label>
      <label class="fld"><span>${allowPartial ? "Amount received" : "Exact bill amount"} (${esc(cur())})</span><input id="manual-pay-amount" type="number" min="0.01" max="${Number(amount).toFixed(2)}" step="0.01" value="${Number(amount).toFixed(2)}"></label>
      
      <label class="fld"><span>Bank reference <small>(Optional)</small></span><input id="manual-pay-reference" maxlength="80" placeholder="Enter UTR / reference if available"></label>
      <div class="checkout-note" id="manual-pay-note">Cash: confirm the amount received at the front desk.</div>
      <label class="check-row"><input id="manual-pay-confirm" type="checkbox"><span>I confirm the payment was actually received / approved outside Aurelia PMS.</span></label>
      <div class="checkout-note"><strong>Card payment unavailable:</strong> Aurelia PMS has no POS terminal or online card gateway. Use Aurelia UPI or cash / bank transfer instead.</div>
      <button class="btn full emerald" type="button" data-action="${action}" data-id="${esc(id)}">Record Payment</button>
    `);
    const method = document.getElementById("manual-pay-method");
    method.addEventListener("change", () => {
      document.getElementById("manual-pay-note").textContent = ({
        cash: "Cash: confirm the amount received at the front desk.",
        bank: "Bank transfer: verify the credit in your bank account. UTR entry is optional."
      })[method.value] || "Select an available payment method.";
    });
  }

  function openManualFolioPaymentModal(bookingId) {
    const b = getBooking(bookingId); if (!b) return;
    const due = bookingDue(b); if (!(due > 0)) { toast("This folio has no balance due."); return; }
    openManualPaymentForm("Record Folio Payment", `${esc(b.g)} · Room ${esc(b.room)} · Balance ${fmtMoney(due)}`, due, "folio-record-manual-payment", b.id, true);
  }

  async function recordManualFolioPayment(bookingId) {
    const b = getBooking(bookingId); if (!b) return;
    const due = bookingDue(b), raw = document.getElementById("manual-pay-amount")?.value.trim() || "";
    const amount = Math.round(Number(raw) * 100) / 100;
    const method = document.getElementById("manual-pay-method")?.value, reference = document.getElementById("manual-pay-reference")?.value.trim() || "";
    if (!raw || !Number.isFinite(amount) || amount <= 0 || amount > due + 0.001) { toast("Enter a valid payment amount no greater than the current folio balance of " + fmtMoney(due) + "."); return; }
    if (!document.getElementById("manual-pay-confirm")?.checked) { toast("Confirm that the payment was received or approved."); return; }
    if (!["cash", "bank"].includes(method) || reference.length > 80) { toast("Use cash or bank transfer and a reference of at most 80 characters."); return; }
    const label = method === "bank" ? "Bank Transfer" : "Cash";
    const oldPays = (b.pays || []).slice(), oldRevenue = Number(S.todayRevenue) || 0, oldAudit = S.audit.slice();
    b.pays = Array.isArray(b.pays) ? b.pays : [];
    b.pays.push({ id: "PAY-" + Date.now() + "-" + (b.pays.length + 1), a: amount, m: label, r: reference || (method === "cash" ? "CASH-" + Date.now() : ""), at: new Date().toISOString(), source: "front-desk" });
    S.todayRevenue = oldRevenue + amount; addAudit("Folio payment recorded", b.g + " · Room " + b.room + " · " + label + " · " + fmtMoney(amount) + " · " + (reference || label));
    if (!(await persistMutation())) { b.pays = oldPays; S.todayRevenue = oldRevenue; S.audit = oldAudit; return; }
    closeModal(); render(); openFolioModal(b.id); toast(label + " payment recorded: " + fmtMoney(amount) + ".");
  }

  function openManualDiningPaymentModal() {
    const table = S.tables.find(x => Number(x.n) === Number(S.activeTable));
    if (!table || !table.o.length) { toast("There is no open dining bill on this table."); return; }
    const amount = table.o.reduce((sum, item) => sum + Number(item.unit) * Number(item.qty), 0);
    openManualPaymentForm("Settle Dining Bill", `Table ${table.n} · ${esc(table.guest || "Walk-in")} · ${fmtMoney(amount)}`, amount, "dining-record-manual-payment", table.n, false);
  }

  async function recordManualDiningPayment(tableId) {
    const table = S.tables.find(x => Number(x.n) === Number(tableId));
    if (!table || !Array.isArray(table.o) || !table.o.length) { toast("There is no open dining bill on this table."); return; }
    const amount = table.o.reduce((sum, x) => sum + Number(x.unit) * Number(x.qty), 0);
    const entered = Math.round((Number(document.getElementById("manual-pay-amount")?.value) || 0) * 100) / 100;
    const method = document.getElementById("manual-pay-method")?.value, reference = document.getElementById("manual-pay-reference")?.value.trim() || "";
    if (!Number.isFinite(amount) || amount <= 0 || Math.abs(entered - amount) > 0.009) { toast("Dining bill must be settled in full: " + fmtMoney(amount) + "."); return; }
    if (!document.getElementById("manual-pay-confirm")?.checked) { toast("Confirm that the payment was received or approved."); return; }
    if (!["cash", "bank"].includes(method) || reference.length > 80) { toast("Use cash or bank transfer and a reference of at most 80 characters."); return; }
    const label = method === "bank" ? "Bank Transfer" : "Cash";
    const oldOrders = table.o.map(x => ({ ...x })), oldSales = S.sales.slice(), oldRevenue = Number(S.todayRevenue) || 0, oldAudit = S.audit.slice();
    const sale = { id: "RS-" + Date.now() + "-" + (S.sales.length + 1), t: table.n, guest: table.guest || "Walk-in", phone: table.phone || "", items: oldOrders, a: amount, m: label, ref: reference || (method === "cash" ? "CASH-" + Date.now() : ""), at: new Date().toISOString(), status: "paid", postedToHotel: false };
    S.sales.push(sale); table.o = []; S.todayRevenue = oldRevenue + amount;
    addAudit("Dining bill settled", sale.guest + " · Table " + table.n + " · " + label + " · " + fmtMoney(amount) + " · " + (reference || label));
    if (!(await persistMutation())) { table.o = oldOrders; S.sales = oldSales; S.todayRevenue = oldRevenue; S.audit = oldAudit; return; }
    closeModal(); render(); toast(label + " dining payment recorded: " + fmtMoney(amount) + ".");
  }

  async function completeCheckout(bookingId) {
    const b = getBooking(bookingId);
    if (!b || b.st !== "in") { toast("This reservation is not currently checked in."); return; }
    const due = bookingDue(b);
    if (due > 0) { await openCheckoutModal(b.id); toast("Settle the remaining balance before checkout."); return; }
    const room = getRoom(b.room);
    const previousBooking = { ...b }, previousRoom = room ? { ...room } : null, previousAudit = S.audit.slice();
    b.st = "done"; b.actualCheckOutAt = new Date().toISOString();
    if (room && !S.bookings.some(other => other.id !== b.id && String(other.room) === String(b.room) && other.st === "in")) room.s = "clean";
    addAudit("Check-out", `${b.g} · Room ${b.room} marked for cleaning`);
    if (!(await persistMutation())) {
      Object.assign(b, previousBooking); if (room && previousRoom) Object.assign(room, previousRoom);
      S.audit = previousAudit; return;
    }
    closeModal(); render(); toast(`${b.g} checked out. Room ${b.room} sent to Housekeeping.`);
  }

  async function openCheckoutModal(bookingId) {
    const b = getBooking(bookingId);
    if (!b || b.st !== "in") { toast("Only an in-house reservation can be checked out."); return; }
    const due = bookingDue(b);
    const total = bookingTotal(b), paid = bookingPaid(b);
    if (!b.iv) {
      const oldSeq = Number(S.invoiceSeq) || 0, used = new Set(S.bookings.filter(row => row.iv).map(row => String(row.iv)));
      const year = Number(new Intl.DateTimeFormat("en-IN", { timeZone: IST_TZ, year: "numeric" }).format(new Date()));
      let next = oldSeq;
      do { next++; b.iv = "INV-" + year + "-" + String(next).padStart(4, "0"); } while (used.has(b.iv));
      S.invoiceSeq = next;
      if (!(await persistMutation())) { b.iv = ""; S.invoiceSeq = oldSeq; return; }
    }
    openModal("Guest Check-Out", `${esc(b.g)} · Room ${esc(b.room)} · Invoice ${esc(b.iv)}`, `
      <div class="card card-tight" style="margin-bottom:12px;background:var(--bg-card-2)">
        <div class="row"><span>Folio total</span><strong>${fmtMoney(total)}</strong></div>
        <div class="row" style="margin-top:5px"><span>Payments received</span><strong style="color:var(--emerald)">${fmtMoney(paid)}</strong></div>
        <div class="row" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border)"><strong>Balance due</strong><strong style="font-size:24px;color:${due > 0 ? "var(--gold)" : "var(--emerald)"}">${fmtMoney(due)}</strong></div>
      </div>
      ${due > 0 ? `
        <div class="stack" style="gap:10px">
          <label class="fld"><span>Payment Method</span><select id="checkout-method"><option value="upi">Aurelia UPI · Payment Link</option><option value="cash">Cash</option><option value="bank">Bank Transfer</option></select></label>
          <label class="fld"><span>Amount received (${esc(cur())})</span><input id="checkout-amount" type="number" min="0.01" max="${due.toFixed(2)}" step="0.01" value="${due.toFixed(2)}"></label>
          <label class="fld"><span>Bank reference <small>(Optional)</small></span><input id="checkout-reference" maxlength="80" placeholder="Enter UTR / reference if available"></label>
          <div class="checkout-note" id="checkout-method-note">Aurelia UPI: create an exact-amount request, then verify the bank credit before posting.</div>
          <label class="check-row"><input id="checkout-payment-confirm" type="checkbox"><span>I confirm this payment was actually received / approved outside Aurelia PMS.</span></label>
          <button id="checkout-record-payment" class="btn full emerald" type="button" data-action="checkout-record-payment" data-id="${esc(b.id)}">Create Aurelia UPI Request</button>
          <div class="checkout-note"><strong>Card payment unavailable:</strong> Aurelia PMS has no POS terminal or online card gateway. Use Aurelia UPI, cash or bank transfer.</div>
        </div>
      ` : `
        <div class="tag ready" style="display:inline-flex;margin-bottom:12px">FOLIO PAID IN FULL</div>
        <p class="muted">All charges are settled. Complete check-out to release Room ${esc(b.room)} to Housekeeping.</p>
        <button class="btn full emerald" type="button" data-action="checkout-finish" data-id="${esc(b.id)}">Complete Check-Out</button>
      `}
      <div class="row-wrap" style="margin-top:12px">
        <button class="btn sm ghost" type="button" data-action="invoice" data-id="${esc(b.id)}">View Invoice</button>
        <button class="btn sm ghost" type="button" data-action="close-modal">Close</button>
      </div>
    `);
    const method = document.getElementById("checkout-method");
    if (method) method.addEventListener("change", () => {
      const note = document.getElementById("checkout-method-note");
      if (note) note.textContent = ({
        cash: "Cash: confirm the amount physically received at the front desk.",
        bank: "Bank transfer: verify the credit in the receiving bank account. UTR entry is optional.",
        upi: "Aurelia UPI: create an exact-amount request, share the QR/link with the guest, then verify the bank credit before posting."
      })[method.value] || "Select an available payment method.";
      const submit = document.getElementById("checkout-record-payment");
      if (submit) submit.textContent = method.value === "upi" ? "Create Aurelia UPI Request" : "Record Payment & Recalculate Balance";
    });
  }

  async function recordCheckoutPayment(bookingId) {
    const b = getBooking(bookingId); if (!b || b.st !== "in") return;
    const due = bookingDue(b);
    const amount = Math.round((Number(document.getElementById("checkout-amount")?.value) || 0) * 100) / 100;
    const method = document.getElementById("checkout-method")?.value || "cash";
    const reference = document.getElementById("checkout-reference")?.value.trim() || "";
    const confirmed = !!document.getElementById("checkout-payment-confirm")?.checked;
    if (!(amount > 0) || amount > due + 0.009) { toast(`Enter an amount greater than zero and no more than ${fmtMoney(due)}.`); return; }
    if (!["cash", "bank", "upi"].includes(method)) { toast("This payment method is unavailable. Use Aurelia UPI, cash or bank transfer."); return; }
    if (method === "upi") {
      if (!/^[^\\s@]+@[^\\s@]+$/.test(String(S.settings.upi || "").trim())) { toast("Configure a valid Aurelia UPI ID in Settings before creating a payment request."); return; }
      if (typeof window.openAureliaUpiForFolio !== "function") { toast("Aurelia UPI payment desk is still loading."); return; }
      closeModal();
      window.openAureliaUpiForFolio(b.id, amount);
      return;
    }
    if (!confirmed) { toast("Confirm that the cash or bank payment was actually received."); return; }
    const previousPays = (b.pays || []).slice(), previousRevenue = S.todayRevenue, previousAudit = S.audit.slice();
    const label = method === "bank" ? "Bank Transfer" : "Cash";
    b.pays = b.pays || [];
    b.pays.push({ a: amount, m: label, r: reference || (method === "cash" ? "CASH-" + Date.now() : ""), at: new Date().toISOString(), source: "front-desk" });
    S.todayRevenue += amount;
    addAudit("Front-desk payment recorded", `${b.g} · Room ${b.room} · ${label} · ${fmtMoney(amount)} · ${reference || label}`);
    if (!(await persistMutation())) { b.pays = previousPays; S.todayRevenue = previousRevenue; S.audit = previousAudit; return; }
    closeModal(); render(); await openCheckoutModal(b.id);
    toast(`${label} payment recorded: ${fmtMoney(amount)}.`);
  }

  async function openInvoiceModal(id) {
    const b = getBooking(id);
    if (!b) return;
    if (!b.iv) {
      const oldSeq = Number(S.invoiceSeq) || 0, used = new Set(S.bookings.filter(row => row.iv).map(row => String(row.iv)));
      const year = Number(new Intl.DateTimeFormat("en-IN", { timeZone: IST_TZ, year: "numeric" }).format(new Date()));
      let next = oldSeq;
      do { next++; b.iv = "INV-" + year + "-" + String(next).padStart(4, "0"); } while (used.has(b.iv));
      S.invoiceSeq = next;
      if (!(await persistMutation())) { b.iv = ""; S.invoiceSeq = oldSeq; return; }
    }
    const s = S.settings;
    const g = getGuest(b.g) || {};
    const total = bookingTotal(b), paid = bookingPaid(b), due = bookingDue(b);
    const taxAmt = s.gst > 0 ? Math.round((total * s.gst) / (100 + Number(s.gst))) : 0;
    const uri = due > 0 ? buildUpiUri(due, "Invoice " + b.iv, b.iv) : "";

    openModal("Tax Invoice", b.iv, `
      <div class="invoice-paper print-area">
        ${due <= 0 ? '<div class="paid-stamp">PAID</div>' : ""}
        <div class="row" style="align-items:flex-start;border-bottom:1px solid #dfd6c3;padding-bottom:14px">
          <div>
            ${propertyLogoMarkup("invoice-logo")}
            <h3>${esc(s.name)}</h3>
            <div style="font-size:12px;color:#55665c">${esc(s.addr)}<br>${esc(s.phone)} · GSTIN ${esc(s.tax || "—")}</div>
          </div>
          <div style="text-align:right">
            <strong style="font:700 22px var(--serif);color:#133829;display:block">INVOICE</strong>
            <span style="font-size:12px;color:#8a6d32;font-weight:600">${esc(b.iv)}</span>
            <div style="font-size:11.5px;color:#6a7870">${fmtDateFull(new Date().toISOString())}</div>
          </div>
        </div>

        <div style="margin:14px 0;font-size:13px">
          <div style="font-size:11px;text-transform:uppercase;color:#6a7870">Billed To</div>
          <strong style="font:600 20px var(--serif);color:#133829">${esc(b.g)}</strong>
          <div style="color:#4b5c52">Room ${esc(b.room)} · ${fmtDate(b.in)} to ${fmtDate(b.out)} (${nightsOf(b)} nights)</div>
          <div style="font-size:12px;color:#6a7870">${esc(g.ph || "")}${g.idn ? " · " + esc(g.idt) + ": " + esc(g.idn) : ""}</div>
        </div>

        <table class="invoice-table">
          <thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead>
          <tbody>
            <tr><td>Room ${esc(b.room)} Accommodation</td><td>${nightsOf(b)}</td><td>${fmtMoney(roomSubtotal(b))}</td></tr>
            ${(b.ch || []).map(c => `<tr><td>${esc(c.l)}</td><td>1</td><td>${fmtMoney(c.a)}</td></tr>`).join("")}
            ${b.dc ? `<tr><td>Guest Discount</td><td>—</td><td>−${fmtMoney(b.dc)}</td></tr>` : ""}
          </tbody>
        </table>

        <div style="margin-left:auto;max-width:260px;font-size:13px">
          ${taxAmt ? `<div class="row" style="padding:4px 0;color:#5b6b62"><span>Incl. GST (${s.gst}%)</span><span>${fmtMoney(taxAmt)}</span></div>` : ""}
          <div class="row" style="padding:6px 0;font-weight:700;border-top:1px solid #cbd5ce"><span>Grand Total</span><span>${fmtMoney(total)}</span></div>
          <div class="row" style="padding:4px 0;color:#177d56"><span>Payments Received</span><span>−${fmtMoney(paid)}</span></div>
          <div class="row" style="padding:7px 0;font:700 18px var(--serif);color:#133829;border-top:1px solid #cbd5ce"><span>Balance Due</span><span>${fmtMoney(due)}</span></div>
        </div>

        ${due > 0 ? `
          <div class="checkout-note" style="margin-top:16px">
            <strong>Outstanding balance · ${fmtMoney(due)}</strong>
            <div style="margin-top:8px"><button class="btn full" type="button" data-action="upi-create-folio" data-id="${esc(b.id)}">Create Aurelia UPI QR & Guest Payment Request</button></div>
          </div>
        ` : ""}

        <div style="margin-top:16px;padding-top:10px;border-top:1px solid #e6dec9;font-size:11.5px;color:#69786f">
          ${esc(s.terms || "")}
        </div>
      </div>
      <div class="row-wrap no-print" style="margin-top:14px">
        <button class="btn sm" type="button" data-action="print-now">Print / Save PDF</button>
        <button class="btn sm ghost" type="button" data-action="copy-invoice" data-id="${esc(b.id)}">Copy Summary</button>
      </div>
    `);
  }

  function openThermalModal(title, guest, room, ref, items, total, paid, due) {
    openModal("Thermal Receipt", "80mm / 58mm roll preview", `
      <div class="row-wrap no-print" style="margin-bottom:12px">
        <button class="chip on" type="button" data-action="thermal-width" data-w="w80">80mm Roll</button>
        <button class="chip" type="button" data-action="thermal-width" data-w="w58">58mm Roll</button>
        <button class="btn sm" type="button" data-action="print-now" style="margin-left:auto">Print Receipt</button>
      </div>
      <div class="thermal-paper w80 print-area" id="thermal-doc">
        <div style="text-align:center">
          ${propertyLogoMarkup("thermal-logo")}
          <strong style="font-size:15px">${esc(S.settings.name)}</strong><br>
          <span>${esc(title)}</span><br>
          <span style="font-size:10.5px">${fmtDateTime(new Date().toISOString())}</span>
        </div>
        <hr class="thermal-rule">
        <div>Guest: ${esc(guest)}</div>
        ${room ? `<div>Room: ${esc(room)}</div>` : ""}
        <div>Ref: ${esc(ref)}</div>
        <hr class="thermal-rule">
        ${items.map(([l, a]) => `<div class="row"><span>${esc(l)}</span><strong>${fmtMoney(a)}</strong></div>`).join("")}
        <hr class="thermal-rule">
        <div class="row" style="font-weight:700;font-size:14px"><span>TOTAL</span><span>${fmtMoney(total)}</span></div>
        <div class="row"><span>PAID</span><span>${fmtMoney(paid)}</span></div>
        <div class="row"><span>BALANCE</span><span>${fmtMoney(due)}</span></div>
        <hr class="thermal-rule">
        <div style="text-align:center;font-size:10.5px">Thank you · Aurelia PMS</div>
      </div>
    `);
  }

  function openExtendStayModal(id) {
    const b = getBooking(id);
    if (!b) return;
    const r = getRoom(b.room);
    const minNext = ymd(Number(b.out) + 1);
    openModal("Extend Stay", `${esc(b.g)} · Room ${esc(b.room)} · Current checkout ${fmtDate(b.out)}`, `
      <div class="grid g2">
        <label class="fld"><span>New Checkout Date</span><input id="ext-date" type="date" min="${minNext}" value="${minNext}"></label>
        <label class="fld"><span>Checkout Time</span><input id="ext-time" type="time" value="${esc(b.checkOutTime || "11:00")}"></label>
      </div>
      <div id="ext-preview" class="card card-tight" style="margin-bottom:14px"></div>
      <button class="btn full" id="ext-confirm-btn" type="button" data-action="submit-extend" data-id="${esc(b.id)}">Confirm Extension</button>
    `);
    const updatePreview = () => {
      const val = document.getElementById("ext-date").value;
      const newOut = offsetFromYmd(val);
      const box = document.getElementById("ext-preview");
      const btn = document.getElementById("ext-confirm-btn");
      const extra = newOut - Number(b.out);
      if (extra < 1) {
        box.textContent = "Choose a checkout date later than " + fmtDate(b.out) + ".";
        btn.disabled = true;
        return;
      }
      const conflict = S.bookings.find(x => x.id !== b.id && String(x.room) === String(b.room) && x.st !== "done" && Number(x.in) < newOut && Number(x.out) > Number(b.out));
      if (conflict) {
        box.innerHTML = `<span style="color:var(--crimson)">Conflict: Room ${esc(b.room)} is reserved by ${esc(conflict.g)} (${fmtDate(conflict.in)} – ${fmtDate(conflict.out)}).</span>`;
        btn.disabled = true;
        return;
      }
      const addCost = extra * bookingNightlyRate(b);
      box.innerHTML = `<strong>+${extra} night${extra > 1 ? "s" : ""}</strong> · Additional room charge: <strong style="color:var(--gold)">${fmtMoney(addCost)}</strong>. No overlapping bookings found.`;
      btn.disabled = false;
    };
    document.getElementById("ext-date").addEventListener("input", updatePreview);
    updatePreview();
  }

  function openUpiIntentModal(sessId) {
    const s = S.upiSessions.find(x => x.id === sessId);
    if (!s) return;
    const uri = buildUpiUri(s.amount, s.note, s.id);
    if (!uri) { toast("Set a valid Aurelia UPI ID (name@bank) in Settings first."); return; }
    openModal("UPI Payment Intent", `${esc(s.guestName)} · ${esc(s.id)} · Manual verification required`, `
      <div class="upi-intent-card">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#5b6e63">Exact Amount · INR</div>
        <div style="font:700 32px var(--serif);color:#133829;margin:4px 0">${fmtMoney(s.amount)}</div>
        ${upiIntentAction(uri, s.amount, S.settings.upi)}
        <div style="font-size:11.5px;color:#5b6e63;margin-top:8px">${esc(s.note)}</div>
      </div>
      <div class="checkout-note" style="margin:10px 0">Opening the UPI app or seeing a guest screenshot does not confirm payment. Verify the exact credit in the receiving bank account before posting to the folio; UTR entry is optional.</div>
      <div class="row-wrap">
        <button class="btn full emerald" type="button" data-action="upi-whatsapp-send" data-id="${esc(s.id)}">Send Payment Link on WhatsApp</button>
        <button class="btn full ghost" type="button" data-action="upi-verify-modal" data-id="${esc(s.id)}">Verify Bank Credit</button>
      </div>
      <div class="dim" style="margin-top:6px">Recipient: ${esc(s.guestPhone || "No phone number saved in guest profile")}</div>
      <div class="checkout-note" style="margin-top:10px"><strong>Card payment unavailable.</strong> The supplied external card option is a physical POS-counter workflow. Aurelia has no POS terminal and no online card-acquiring gateway configured, so debit/credit card payments are not offered here.</div>
    `);
  }

  function openUpiVerifyModal(sessId, prefillUtr) {
    const s = S.upiSessions.find(x => x.id === sessId);
    if (!s) return;
    openModal("Verify Aurelia UPI Payment", `${esc(s.guestName)} · ${fmtMoney(s.amount)}`, `
      <div class="card card-tight" style="margin-bottom:12px;background:var(--bg-card-2)">
        <div class="row"><span>Session</span><strong>${esc(s.id)}</strong></div>
        <div class="row" style="margin-top:4px"><span>Locked Amount</span><strong style="color:var(--gold)">${fmtMoney(s.amount)}</strong></div>
      </div>
      <label class="fld"><span>UPI UTR / Bank Reference Number <small>(Optional)</small></span><input id="upi-utr-input" value="${esc(prefillUtr || "")}" inputmode="numeric" autocomplete="off" placeholder="Enter only if available"></label>
      <div class="checkout-note" style="margin:8px 0">UTR entry is optional. You can post the payment after verifying the exact credit in your bank account. If supplied, the UTR is saved for reconciliation.</div>
      <label class="check-row">
        <input id="upi-manual-confirm" type="checkbox">
        <span>I have verified in the receiving bank account that <strong>${fmtMoney(s.amount)}</strong> has actually been credited.</span>
      </label>
      <button class="btn full emerald" type="button" data-action="upi-commit-verify" data-id="${esc(s.id)}">Confirm &amp; Post to Ledger</button>
    `);
  }

  function createUpiSession({ kind, bookingId, tableId, guestName, room, amount, note }) {
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || Math.round(numericAmount * 100) !== numericAmount * 100) {
      toast("Enter a valid positive amount with no more than two decimal places."); return null;
    }
    if (!/^[^\s@]+@[^\s@]+$/.test(String(S.settings.upi || "").trim())) {
      toast("Configure a valid receiving UPI ID in Settings before creating a guest payment link."); return null;
    }
    const linkedBooking = bookingId ? getBooking(bookingId) : null;
    const linkedTable = tableId ? S.tables.find(x => Number(x.n) === Number(tableId)) : null;
    const resolvedGuestName = guestName || (linkedBooking && linkedBooking.g) || (linkedTable && linkedTable.guest) || "Guest";
    const guestRecord = S.guests.find(x => x.n === resolvedGuestName);
    const guestPhone = String((linkedBooking && (linkedBooking.phone || linkedBooking.ph)) ||
      (linkedTable && linkedTable.phone) || (guestRecord && (guestRecord.ph || guestRecord.phone)) || "").trim();
    const sess = {
      id: "UPI-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 7).toUpperCase(),
      kind,
      bookingId: bookingId || null,
      tableId: tableId || null,
      guestName: resolvedGuestName,
      guestPhone,
      room: room || "",
      amount: Math.round(numericAmount * 100) / 100,
      note: note || "Aurelia UPI Collection",
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
      utr: ""
    };
    S.upiSessions.unshift(sess);
    addAudit("Aurelia UPI session created", `${sess.id} · ${sess.guestName} · ${fmtMoney(sess.amount)}`);
    persistMutation().then(async saved => {
      if (!saved) return;
      render();
      openUpiIntentModal(sess.id);
    });
    return sess;
  }

  function commitUpiVerification(sessId, utr) {
    const s = S.upiSessions.find(x => x.id === sessId);
    if (!s || s.status !== "ACTIVE") return;
    const before = JSON.stringify(S);
    const checkoutBookingId = s.kind === "folio" ? s.bookingId : null;
    const now = new Date().toISOString();
    if (s.kind === "folio" && s.bookingId) {
      const b = getBooking(s.bookingId);
      if (!b) { toast("Linked folio not found."); return; }
      b.pays = b.pays || [];
      b.pays.push({ a: s.amount, m: "Aurelia UPI", r: utr, at: now });
      S.todayRevenue += s.amount;
      addAudit("Aurelia UPI payment posted", `${fmtMoney(s.amount)} · Room ${b.room} · UTR ${utr}`);
    } else if (s.kind === "restaurant" && s.tableId) {
      const t = S.tables.find(x => Number(x.n) === Number(s.tableId));
      if (!t || !t.o.length) { toast("Linked dining table has no open order."); return; }
      const sale = {
        id: "RS-" + String(Date.now()).slice(-5),
        t: t.n,
        guest: t.guest || s.guestName || "Walk-in",
        phone: t.phone || "",
        items: t.o.map(x => ({ ...x })),
        a: s.amount,
        m: "Aurelia UPI",
        ref: utr,
        at: now,
        status: "paid",
        postedToHotel: false
      };
      S.sales.push(sale);
      t.o = [];
      S.todayRevenue += s.amount;
      addAudit("Restaurant UPI settled", `${sale.guest} · Table ${t.n} · ${fmtMoney(s.amount)}`);
    } else {
      S.todayRevenue += s.amount;
      addAudit("Standalone UPI verified", `${s.guestName} · ${fmtMoney(s.amount)} · UTR ${utr}`);
    }
    s.status = "VERIFIED";
    s.utr = utr;
    s.verifiedAt = now;
    S.upiAlerts.forEach(al => {
      if (al.status === "OPEN" && utr && al.utr === utr && Math.abs(al.amount - s.amount) < 0.01) al.status = "RECONCILED";
    });
    persistMutation().then(async saved => {
      if (!saved) {
        // Restore the pre-posting in-memory snapshot so a failed write cannot leave a
        // session appearing VERIFIED while the ledger remains uncommitted on device.
        try { normalizeLoadedState(JSON.parse(before)); render(); openUpiIntentModal(sessId); }
        catch (_) { setPersistenceState("unavailable", "NOT SAVED — verification could not be committed. Restore a verified backup before further changes."); }
        return;
      }
      closeModal();
      render();
      toast(`${fmtMoney(s.amount)} bank credit verified and posted.`);
      if (checkoutBookingId) await openCheckoutModal(checkoutBookingId);
    });
  }

  function downloadCsv(filename, rows) {
    const csv = "\uFEFF" + rows.map(r => r.map(v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"').join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast("Exported " + filename);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(successMsg), () => fallbackCopy(text, successMsg));
    } else fallbackCopy(text, successMsg);
  }

  function fallbackCopy(text, successMsg) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(successMsg);
    } catch (e) { toast("Copy failed."); }
  }

  /* Android soft keyboard / visual viewport coordination for bottom sheets. */
  function updateVisibleModalViewport() {
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const viewportOffsetTop = window.visualViewport?.offsetTop || 0;
    document.documentElement.style.setProperty("--aurelia-visual-height", Math.max(240, Math.floor(viewportHeight)) + "px");
    document.documentElement.style.setProperty("--aurelia-visual-offset-top", Math.max(0, Math.floor(viewportOffsetTop)) + "px");
    const panel = document.getElementById("modal-panel");
    const active = document.activeElement;
    if (panel?.classList.contains("cancellation-modal") && active && panel.contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) {
      requestAnimationFrame(() => active.scrollIntoView({ block: "center", behavior: "smooth" }));
    }
  }
  window.visualViewport?.addEventListener("resize", updateVisibleModalViewport);
  window.visualViewport?.addEventListener("scroll", updateVisibleModalViewport);
  window.addEventListener("resize", updateVisibleModalViewport);
  document.addEventListener("focusin", event => {
    const panel = document.getElementById("modal-panel");
    if (panel?.classList.contains("cancellation-modal") && panel.contains(event.target)) {
      updateVisibleModalViewport();
      requestAnimationFrame(() => event.target.scrollIntoView({ block: "center", behavior: "smooth" }));
    }
  });

  /* ================= DELEGATED EVENT HANDLER ================= */
  document.addEventListener("click", async e => {
    if (e.target.id === "modal-root") { closeModal(); return; }

    const navBtn = e.target.closest("[data-nav]");
    if (navBtn) {
      S.tab = navBtn.dataset.nav;
      window.scrollTo({ top: 0, behavior: "auto" });
      render();
      return;
    }

    const rf = e.target.closest("[data-room-filter]");
    if (rf) { S.roomFilter = rf.dataset.roomFilter; render(); return; }

    const sf = e.target.closest("[data-stay-filter]");
    if (sf) { S.stayFilter = sf.dataset.stayFilter; render(); return; }

    const ft = e.target.closest("[data-fin-tab]");
    if (ft) { S.finTab = ft.dataset.finTab; render(); return; }

    const actEl = e.target.closest("[data-action]");
    if (!actEl) return;
    const act = actEl.dataset.action;

    if (act === "close-modal") { closeModal(); return; }
    if (act === "print-now") { printActiveDocument(actEl); return; }
    if (act === "check-avail") { openAvailabilityModal(); return; }
    if (act === "new-booking") { openNewBookingModal(actEl.dataset.room, actEl.dataset.day, actEl.dataset.nights, actEl.dataset.guest); return; }

    if (act === "add-booking-occupant") {
      const host = document.getElementById("nb-occupants");
      const count = host.querySelectorAll(".nb-occupant-row").length;
      host.insertAdjacentHTML("beforeend", bookingOccupantRow({}, count));
      return;
    }
    if (act === "remove-booking-occupant") { actEl.closest(".nb-occupant-row")?.remove(); return; }
    if (act === "add-booking-vehicle") {
      const host = document.getElementById("nb-vehicles");
      const count = host.querySelectorAll(".nb-vehicle-row").length;
      host.insertAdjacentHTML("beforeend", bookingVehicleRow({}, count));
      return;
    }
    if (act === "remove-booking-vehicle") { actEl.closest(".nb-vehicle-row")?.remove(); return; }

    if (act === "submit-booking") {
      const ci = document.getElementById("nb-in").value;
      const co = document.getElementById("nb-out").value;
      const tin = document.getElementById("nb-tin").value || "14:00";
      const tout = document.getElementById("nb-tout").value || "11:00";
      const selectedRooms = [...document.querySelectorAll(".nb-room-choice:checked")].map(input => input.value);
      const name = document.getElementById("nb-name").value.trim();
      const phone = document.getElementById("nb-phone").value.trim();
      const idt = document.getElementById("nb-idt").value;
      const idn = document.getElementById("nb-idn").value.trim();
      const occupants = [...document.querySelectorAll(".nb-occupant-row")].map(row => ({
        n: row.querySelector('[data-nb-occ="name"]').value.trim(),
        rel: row.querySelector('[data-nb-occ="rel"]').value.trim(),
        idt: row.querySelector('[data-nb-occ="idt"]').value,
        idn: row.querySelector('[data-nb-occ="idn"]').value.trim()
      })).filter(x => x.n || x.rel || x.idn);
      const vehicles = [...document.querySelectorAll(".nb-vehicle-row")].map(row => ({
        ty: row.querySelector('[data-nb-veh="type"]').value.trim(),
        reg: row.querySelector('[data-nb-veh="reg"]').value.trim().toUpperCase().replace(/\s+/g, " ")
      })).filter(x => x.ty || x.reg);
      const a = offsetFromYmd(ci), z = offsetFromYmd(co);
      const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(offsetFromYmd(value)) && ymd(offsetFromYmd(value)) === value;
      const validTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
      const advanceRaw = document.getElementById("nb-advance").value.trim();
      const advance = advanceRaw === "" ? 0 : Math.round(Number(advanceRaw) * 100) / 100;
      const advanceMethod = document.getElementById("nb-advance-method").value;
      const advanceReference = document.getElementById("nb-advance-reference").value.trim();
      const advanceConfirmed = document.getElementById("nb-advance-confirm").checked;
      if (!name || !selectedRooms.length || !validDate(ci) || !validDate(co) || !Number.isFinite(a) || !Number.isFinite(z) || z <= a) {
        toast("Enter a guest name, select at least one room, and choose valid arrival and departure dates."); return;
      }
      if (!validTime(tin) || !validTime(tout)) { toast("Enter valid check-in and check-out times."); return; }
      if (new Set(selectedRooms).size !== selectedRooms.length) { toast("A room can only be selected once per reservation."); return; }
      const unavailable = selectedRooms.find(roomNum => !getRoom(roomNum) || !isRoomFree(roomNum, a, z));
      if (unavailable) { toast(`Room ${unavailable} is already booked during those dates.`); return; }
      const reservationValue = selectedRooms.reduce((sum, roomNum) => sum + (Number(getRoom(roomNum)?.r) || 0) * (z - a), 0);
      if (!Number.isFinite(advance) || advance < 0 || advance > reservationValue) { toast(`Advance must be between 0 and the reservation total (${fmtMoney(reservationValue)}).`); return; }
      if (advanceMethod !== "upi") { toast("This advance payment method is unavailable."); return; }
      if (advance > 0 && !advanceConfirmed) { toast("Confirm that the advance was actually received and verified."); return; }
      if (advance > 0 && !advanceReference) { toast("Enter the UPI UTR / bank reference for this advance."); return; }
      if (occupants.some(x => !x.n || !x.idn)) { toast("Each additional occupant needs a name and government ID number."); return; }
      if (vehicles.some(x => !x.ty || !x.reg)) { toast("Each vehicle needs a type and registration number."); return; }
      const previousBookings = S.bookings.slice();
      const previousGuests = S.guests.map(guest => ({ ...guest, occ: Array.isArray(guest.occ) ? guest.occ.map(item => ({ ...item })) : guest.occ, veh: Array.isArray(guest.veh) ? guest.veh.map(item => ({ ...item })) : guest.veh }));
      const previousNextId = S.nextId, previousRevenue = S.todayRevenue, previousAudit = S.audit.slice();
      const g = getGuest(name);
      if (!g) S.guests.push({ n: name, ph: phone, em: "", idt, idn, occ: occupants, veh: vehicles });
      else {
        if (phone) g.ph = phone;
        if (idn) { g.idt = idt; g.idn = idn; }
        g.occ = occupants; g.veh = vehicles;
      }
      const groupId = "GRP-" + String(Date.now()).slice(-8) + "-" + String(S.nextId + 1);
      const roomWeights = selectedRooms.map(roomNum => Math.max(0, bookingNightlyRate({ room: roomNum }) * (z - a)));
      const totalWeight = roomWeights.reduce((sum, value) => sum + value, 0) || selectedRooms.length;
      let advanceRemaining = advance;
      selectedRooms.forEach((roomNum, index) => {
        const rateAtBooking = Number(getRoom(roomNum)?.r) || 0;
        const proportionalShare = totalWeight > 0 ? advance * roomWeights[index] / totalWeight : advance / selectedRooms.length;
        const share = index === selectedRooms.length - 1 ? advanceRemaining : Math.min(advanceRemaining, Math.round(proportionalShare * 100) / 100);
        advanceRemaining = Math.round((advanceRemaining - share) * 100) / 100;
        const pays = share > 0 ? [{ a: share, m: "Aurelia UPI Advance", r: advanceReference, at: new Date().toISOString() }] : [];
        const createdAt = new Date().toISOString();
        const nb = { id: ++S.nextId, groupId, groupLead: index === 0, createdAt, g: name, room: roomNum, rateAtBooking, in: a, out: z, st: "res", checkInTime: tin, checkOutTime: tout, dc: 0, ch: [], pays, oc: occupants, veh: vehicles, extensionHistory: [] };
        S.bookings.unshift(nb);
      });
      if (advance > 0) S.todayRevenue += advance;
      addAudit("Reservation group confirmed", `${name} · ${selectedRooms.length} room(s): ${selectedRooms.join(", ")} · Advance ${fmtMoney(advance)} · ${fmtDate(a)} – ${fmtDate(z)}`);
      if (!(await persistMutation())) {
        S.bookings = previousBookings; S.guests = previousGuests; S.nextId = previousNextId;
        S.todayRevenue = previousRevenue; S.audit = previousAudit;
        return;
      }
      closeModal();
      S.tab = "stays"; S.stayFilter = "res"; render();
      toast(`${selectedRooms.length} room(s) reserved under ${name}${advance > 0 ? ` · Advance ${fmtMoney(advance)} recorded` : ""}`);
      return;
    }

    if (act === "checkin") {
      const b = getBooking(actEl.dataset.id);
      if (!b) return;
      const g = getGuest(b.g);
      const r = getRoom(b.room);
      if (r && r.s !== "ready") { toast(`Room ${b.room} is currently ${r.s}. Release it in Housekeeping first.`); return; }
      openModal("Confirm Check-In", `${esc(b.g)} · Room ${esc(b.room)}`, `
        ${!idComplete(g) ? '<div class="card card-tight" style="border-color:var(--crimson);margin-bottom:12px;color:var(--crimson)">ID number missing on guest profile. Record it below before completing check-in.</div>' : ""}
        <label class="fld"><span>Actual Check-In Time</span><input id="ci-time" type="time" value="${esc(b.checkInTime || "14:00")}"></label>
        <label class="fld"><span>Verified Government ID Number</span><input id="ci-idn" value="${esc(g ? g.idn : "")}" placeholder="Required for check-in"></label>
        <button class="btn full emerald" type="button" data-action="submit-checkin" data-id="${esc(b.id)}">Complete Check-In</button>
      `);
      return;
    }

    if (act === "submit-checkin") {
      const b = getBooking(actEl.dataset.id);
      if (!b || b.st !== "res") { toast("Only an active reservation can be checked in."); return; }
      const idn = document.getElementById("ci-idn")?.value.trim() || "";
      const checkInTime = document.getElementById("ci-time")?.value || b.checkInTime || "14:00";
      const todayOffset = offsetFromYmd(ymd(0));
      if (!idn) { toast("Government ID number is mandatory for check-in."); return; }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(checkInTime)) { toast("Enter a valid actual check-in time."); return; }
      if (Number(b.in) > todayOffset || Number(b.out) <= todayOffset) { toast("This reservation is not within its check-in date range."); return; }
      const r = getRoom(b.room);
      if (!r || r.s !== "ready" || !isRoomFree(b.room, b.in, b.out, b.id)) {
        toast("This room is not ready or its reservation dates conflict. Resolve the room status or booking conflict first."); return;
      }
      const previousBooking = { ...b }, previousRoom = { ...r };
      const previousGuests = S.guests.map(guest => ({ ...guest }));
      const previousAudit = S.audit.slice();
      let g = getGuest(b.g);
      if (g) g.idn = idn; else S.guests.push({ n: b.g, ph: "", em: "", idt: ID_TYPES[0], idn, occ: [], veh: [] });
      b.checkInTime = checkInTime; b.actualCheckInAt = new Date().toISOString(); b.st = "in"; r.s = "occ";
      addAudit("Check-in", `${b.g} · Room ${b.room} at ${b.checkInTime}`);
      if (!(await persistMutation())) {
        Object.assign(b, previousBooking); Object.assign(r, previousRoom);
        S.guests = previousGuests; S.audit = previousAudit;
        return;
      }
      closeModal(); render(); toast(`${b.g} checked into Room ${b.room}`);
      return;
    }

    if (act === "folio-manual-payment") { openManualFolioPaymentModal(actEl.dataset.id); return; }
    if (act === "folio-record-manual-payment") { recordManualFolioPayment(actEl.dataset.id); return; }
    if (act === "dining-manual-settle") { openManualDiningPaymentModal(); return; }
    if (act === "dining-record-manual-payment") { recordManualDiningPayment(actEl.dataset.id); return; }
    if (act === "checkout") { await openCheckoutModal(actEl.dataset.id); return; }
    if (act === "checkout-record-payment") { recordCheckoutPayment(actEl.dataset.id); return; }
    if (act === "checkout-finish") { completeCheckout(actEl.dataset.id); return; }
    if (act === "upi-copy-link") { copyText(actEl.dataset.uri || "", "UPI payment link copied"); return; }
    if (act === "upi-share") { shareUpiPayment(actEl.dataset.uri || "", Number(actEl.dataset.amount) || 0); return; }
    if (act === "upi-download-qr") { downloadUpiQr(actEl.dataset.uri || ""); return; }

    if (act === "folio") { openFolioModal(actEl.dataset.id); return; }
    if (act === "invoice") { await openInvoiceModal(actEl.dataset.id); return; }
    if (act === "copy-invoice") {
      const b = getBooking(actEl.dataset.id);
      if (!b) return;
      copyText(`${S.settings.name} Invoice ${b.iv || ""} · ${b.g} (Room ${b.room}) · Total ${fmtMoney(bookingTotal(b))}, Paid ${fmtMoney(bookingPaid(b))}, Balance ${fmtMoney(bookingDue(b))}.`, "Invoice summary copied");
      return;
    }

    if (act === "thermal-folio") {
      const b = getBooking(actEl.dataset.id);
      if (!b) return;
      const items = [[`Room ${b.room} (${nightsOf(b)}n)`, roomSubtotal(b)], ...(b.ch || []).map(c => [c.l, c.a])];
      openThermalModal("GUEST FOLIO", b.g, b.room, b.iv || ("BK-" + b.id), items, bookingTotal(b), bookingPaid(b), bookingDue(b));
      return;
    }

    if (act === "thermal-width") {
      const doc = document.getElementById("thermal-doc");
      if (doc) {
        doc.classList.remove("w80", "w58");
        doc.classList.add(actEl.dataset.w);
        actEl.parentElement.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === actEl));
      }
      return;
    }

    if (act === "folio-add-charge") {
      const b = getBooking(actEl.dataset.id);
      const l = document.getElementById("fol-ch-lbl")?.value.trim() || "";
      const raw = document.getElementById("fol-ch-amt")?.value.trim() || "";
      const a = Number(raw);
      if (!b || !l || l.length > 120 || !raw || !Number.isFinite(a) || a <= 0 || a > 10000000) { toast("Enter a charge description (maximum 120 characters) and a valid amount up to ₹1 crore."); return; }
      const previousCharges = (b.ch || []).slice(), previousAudit = S.audit.slice();
      b.ch = Array.isArray(b.ch) ? b.ch : []; b.ch.push({ l, a: Math.round(a * 100) / 100, c: "ext" });
      addAudit("Folio charge", `${l} · ${fmtMoney(a)} · Room ${b.room}`);
      if (!(await persistMutation())) { b.ch = previousCharges; S.audit = previousAudit; return; }
      render(); openFolioModal(b.id); toast("Charge added to folio"); return;
    }

    if (act === "folio-discount") {
      const b = getBooking(actEl.dataset.id);
      const raw = document.getElementById("fol-dc-amt")?.value.trim() || "";
      const dc = Number(raw);
      const subtotal = roomSubtotal(b) + chargesSubtotal(b);
      if (!b || !raw || !Number.isFinite(dc) || dc < 0 || dc > subtotal || Math.round(dc * 100) / 100 < bookingPaid(b)) {
        toast("Discount cannot exceed the folio subtotal or reduce the total below payments already received."); return;
      }
      const previousDiscount = Number(b.dc) || 0, previousAudit = S.audit.slice();
      b.dc = dc; addAudit("Folio discount", `${fmtMoney(dc)} · Room ${b.room}`);
      if (!(await persistMutation())) { b.dc = previousDiscount; S.audit = previousAudit; return; }
      render(); openFolioModal(b.id); toast("Discount updated"); return;
    }

    if (act === "extend-stay") { openExtendStayModal(actEl.dataset.id); return; }
    if (act === "submit-extend") {
      const b = getBooking(actEl.dataset.id);
      if (!b || !["res", "in"].includes(b.st)) { toast("Only an active reservation or in-house stay can be extended."); return; }
      const newDate = document.getElementById("ext-date")?.value || "";
      const newTime = document.getElementById("ext-time")?.value || b.checkOutTime || "11:00";
      const newOut = offsetFromYmd(newDate);
      const extra = newOut - Number(b.out);
      if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(newDate) || !Number.isFinite(newOut) || ymd(newOut) !== newDate || extra < 1) {
        toast("Choose a valid checkout date later than the current departure."); return;
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(newTime)) { toast("Enter a valid checkout time."); return; }
      const r = getRoom(b.room);
      if (!r || r.s === "out" || !isRoomFree(b.room, b.out, newOut, b.id)) {
        toast("The room is unavailable for the requested extension dates."); return;
      }
      const rate = bookingNightlyRate(b);
      const added = extra * rate;
      const previousBooking = { ...b, extensionHistory: Array.isArray(b.extensionHistory) ? b.extensionHistory.slice() : [] };
      const previousAudit = S.audit.slice();
      b.extensionHistory = b.extensionHistory || [];
      b.extensionHistory.push({ from: fmtDate(b.out), to: fmtDate(newOut), nights: extra, rate, added, at: new Date().toISOString() });
      b.out = newOut; b.checkOutTime = newTime;
      addAudit("Stay extended", `${b.g} · Room ${b.room} · +${extra} night(s) · ${fmtMoney(added)}`);
      if (!(await persistMutation())) { Object.assign(b, previousBooking); S.audit = previousAudit; return; }
      closeModal(); render(); toast(`Stay extended by ${extra} night(s)`);
      return;
    }

    if (act === "cancel-booking") {
      const b = getBooking(actEl.dataset.id);
      if (!b) return;
      openModal("Cancel Reservation", `${esc(b.g)} · Room ${esc(b.room)}`, `
        <p class="muted">Paid to date: <strong>${fmtMoney(bookingPaid(b))}</strong>. Choose cancellation outcome. Refunds are tracked manually in the Cancellation Journal.</p>
        <div class="stack">
          <button class="btn danger full" type="button" data-action="confirm-cancel" data-id="${esc(b.id)}" data-mode="no_refund">Cancel · No Refund (Full Retention)</button>
          <button class="btn ghost full" type="button" data-action="confirm-cancel" data-id="${esc(b.id)}" data-mode="refund_pending">Cancel · Refund Pending Manual Review</button>
        </div>
      `);
      return;
    }

    if (act === "confirm-cancel") {
      const idx = S.bookings.findIndex(x => Number(x.id) === Number(actEl.dataset.id));
      if (idx < 0) { toast("This reservation has already been cancelled or is no longer active."); return; }
      const b = S.bookings[idx];
      const mode = actEl.dataset.mode;
      if (!["no_refund", "refund_pending"].includes(mode)) { toast("Cancellation outcome is invalid."); return; }
      const cancelledRecord = {
        ...b,
        originalPaid: bookingPaid(b),
        cancelledAt: new Date().toISOString(),
        refundStatus: mode === "refund_pending" ? "Pending manual admin review" : "No refund (retained)"
      };
      S.bookings.splice(idx, 1);
      S.cancelled.unshift(cancelledRecord);
      addAudit("Booking cancelled", `${b.g} · Room ${b.room} · ${mode}`);
      if (!(await persistMutation())) {
        S.cancelled.shift();
        S.bookings.splice(idx, 0, b);
        S.audit.shift();
        return;
      }
      closeModal();
      S.stayFilter = "cancelled";
      render();
      toast("Reservation archived in Cancelled Bookings");
      return;
    }
    if (act === "manage-refund") {
      const idx = Number(actEl.dataset.idx);
      const c = S.cancelled[idx];
      if (!c) return;
      const journalRef = "CANCEL-" + c.id;
      const existingJournal = S.financialLedger.find(entry => entry.ref === journalRef);
      const refundLine = existingJournal?.lines?.find(line => line.account === "Refunds Payable Liability");
      const cashLine = existingJournal?.lines?.find(line => line.account === "Cash & Bank");
      const hasRecordedRefund = c.journalRefundAmount != null || !!existingJournal;
      const previousRefund = Number(c.journalRefundAmount ?? refundLine?.credit ?? cashLine?.credit ?? 0);
      const initialRefund = hasRecordedRefund && Number.isFinite(previousRefund) ? previousRefund : Math.max(0, Number(c.originalPaid) || 0);
      openModal("Cancellation Accounting", `${esc(c.g)} · Room ${esc(c.room)}`, `
        <div class="card card-tight" style="margin-bottom:12px">
          <div class="row"><span>Original paid</span><strong>${fmtMoney(c.originalPaid)}</strong></div>
          <div class="row"><span>Journal state</span><strong>${existingJournal ? "Existing entry · will update" : "Not journaled"}</strong></div>
        </div>
        <label class="fld"><span>Refund Amount (${esc(cur())})</span><input id="rf-amt" type="number" inputmode="decimal" min="0" max="${Number(c.originalPaid) || 0}" step="0.01" value="${initialRefund}" autocomplete="off"></label>
        <label class="fld"><span>Journal Status</span>
          <select id="rf-status">
            <option value="pending" ${/pending/i.test(String(c.refundStatus || "")) ? "selected" : ""}>Pending Refund (Liability)</option>
            <option value="refunded" ${/^Refunded/i.test(String(c.refundStatus || "")) ? "selected" : ""}>Refund Transfer Completed · Aurelia UPI</option>
            <option value="no_refund" ${/retained|no refund/i.test(String(c.refundStatus || "")) ? "selected" : ""}>No Refund / Full Retention</option>
          </select>
        </label>
        <div id="rf-completed-fields" class="stack" style="gap:8px">
          <label class="fld"><span>Completed refund transfer UTR / Reference</span><input id="rf-refund-reference" maxlength="80" autocomplete="off" value="${esc(c.refundTransferReference || "")}" placeholder="Enter UTR from your UPI/bank app"></label>
          <label class="check-row"><input id="rf-refund-verified" type="checkbox" ${c.refundTransferVerified === true ? "checked" : ""}><span>I completed this refund through Aurelia UPI / my UPI app and verified the debit in the bank account.</span></label>
          <div class="checkout-note">Aurelia does not send the refund. Complete the transfer yourself, then record its UTR and verify the bank debit. No provider gateway is used.</div>
        </div>
        <button class="btn full" type="button" data-action="commit-refund" data-idx="${idx}">${existingJournal ? "Update Cancellation Journal" : "Commit Cancellation Journal"}</button>
      `, { modalClass: "cancellation-modal", focusId: "rf-amt" });
      const statusSelect = document.getElementById("rf-status");
      const completedFields = document.getElementById("rf-completed-fields");
      const updateRefundFields = () => { completedFields.hidden = statusSelect.value !== "refunded"; };
      statusSelect.addEventListener("change", updateRefundFields);
      updateRefundFields();
      return;
    }

    if (act === "commit-refund") {
      const idx = Number(actEl.dataset.idx);
      const c = S.cancelled[idx];
      if (!c) return;
      const status = document.getElementById("rf-status")?.value;
      if (!["pending", "refunded", "no_refund"].includes(status)) { toast("Choose a valid cancellation journal status."); return; }
      const enteredRefund = status === "no_refund" ? 0 : Number(document.getElementById("rf-amt")?.value);
      const originalPaid = Math.max(0, Math.round((Number(c.originalPaid) || 0) * 100) / 100);
      const refund = Math.round((Number.isFinite(enteredRefund) ? enteredRefund : 0) * 100) / 100;
      if (refund < 0 || refund > originalPaid || (status !== "no_refund" && !Number.isFinite(enteredRefund))) {
        toast(`Refund amount must be between 0 and ${fmtMoney(originalPaid)}.`); return;
      }
      const retained = Math.max(0, originalPaid - refund);
      const transferReference = String(document.getElementById("rf-refund-reference")?.value || "").trim().toUpperCase().slice(0, 80);
      const manualVerified = document.getElementById("rf-refund-verified")?.checked === true;
      if (status === "refunded" && refund > 0 && (!transferReference || !manualVerified)) {
        toast("Enter the refund transfer reference and confirm the UPI/bank debit was verified."); return;
      }
      if ((status === "refunded" || status === "pending") && originalPaid > 0 && refund <= 0) {
        toast("Enter a positive refund amount or choose No Refund / Full Retention."); return;
      }
      if (status === "refunded" && refund > 0 && S.cancelled.some((row, rowIndex) => rowIndex !== idx &&
        String(row.refundTransferReference || "").trim().toUpperCase() === transferReference)) {
        toast("This refund transfer reference is already recorded for another cancellation."); return;
      }
      const lines = [];
      if (status === "pending" && refund > 0) {
        lines.push({ account: "Guest Advances Liability", debit: refund, credit: 0 }, { account: "Refunds Payable Liability", debit: 0, credit: refund });
        if (retained > 0) lines.push({ account: "Guest Advances Liability", debit: retained, credit: 0 }, { account: "Cancellation Revenue", debit: 0, credit: retained });
      } else {
        if (refund > 0) lines.push({ account: "Guest Advances Liability", debit: refund, credit: 0 }, { account: "Cash & Bank", debit: 0, credit: refund });
        if (retained > 0) lines.push({ account: "Guest Advances Liability", debit: retained, credit: 0 }, { account: "Cancellation Revenue", debit: 0, credit: retained });
      }
      const journalRef = "CANCEL-" + c.id;
      const previousLedger = S.financialLedger.slice();
      const existingJournals = S.financialLedger.filter(entry => entry.ref === journalRef);
      const existingJournal = existingJournals[existingJournals.length - 1] || null;
      const previousCancellation = { ...c };
      const previousAudit = S.audit.slice();
      S.financialLedger = collapseDuplicateCancellationJournals(S.financialLedger.filter(entry => entry.ref !== journalRef));
      if (lines.length) {
        S.financialLedger.unshift({
          ...(existingJournal || {}),
          id: existingJournal?.id || "JE-" + String(Date.now()),
          ref: journalRef,
          at: new Date().toISOString(),
          lines
        });
      }
      c.journalRefundAmount = refund;
      c.journalRetainedAmount = retained;
      c.refundTransferReference = status === "refunded" ? transferReference : "";
      c.refundTransferVerified = status === "refunded" ? manualVerified : false;
      c.refundStatus = status === "refunded" ? `Refunded ${fmtMoney(refund)} via Aurelia UPI (Retained ${fmtMoney(retained)})` : status === "pending" ? `Refund Pending ${fmtMoney(refund)} (Retained ${fmtMoney(retained)})` : `Retained ${fmtMoney(retained)}`;
      addAudit(existingJournals.length ? "Cancellation journal updated" : "Cancellation journal committed", `${c.g} · ${journalRef} · ${c.refundStatus}`);
      if (!(await persistMutation())) {
        S.financialLedger = previousLedger;
        Object.assign(c, previousCancellation);
        S.audit = previousAudit;
        return;
      }
      closeModal();
      S.tab = "set";
      S.finTab = "journal";
      render();
      toast(existingJournals.length ? "Cancellation journal updated; duplicate historical postings consolidated." : "Cancellation journal committed.");
      return;
    }

    if (act === "cal-shift") {
      const delta = Number(actEl.dataset.delta);
      S.calOffset = delta === 0 ? 0 : S.calOffset + delta;
      render();
      return;
    }

    /* Rooms CRUD */
    if (act === "room-new" || act === "room-edit") {
      const r = act === "room-edit" ? getRoom(actEl.dataset.room) : { n: "", t: "Courtyard Suite", r: 4800, s: "ready" };
      const isEdit = act === "room-edit" && !!r;
      openModal(isEdit ? "Chamber " + r.n : "Add New Chamber", isEdit ? "Edit chamber rate or housekeeping status" : "Create a new bookable room", `
        <label class="fld"><span>Room Number</span><input id="rm-num" value="${esc(r.n)}" placeholder="e.g. 301"></label>
        <label class="fld"><span>Suite Category</span><input id="rm-type" value="${esc(r.t)}" placeholder="e.g. Courtyard Suite"></label>
        <label class="fld"><span>Nightly Rate (${esc(cur())})</span><input id="rm-rate" type="number" min="1" value="${r.r}"></label>
        ${isEdit && r.s !== "occ" ? `
          <label class="fld"><span>Status</span>
            <select id="rm-status">
              <option value="ready" ${r.s === "ready" ? "selected" : ""}>Ready</option>
              <option value="clean" ${r.s === "clean" ? "selected" : ""}>Needs Cleaning</option>
              <option value="out" ${r.s === "out" ? "selected" : ""}>Out of Service</option>
            </select>
          </label>
        ` : ""}
        <div class="row-wrap">
          <button class="btn full" type="button" data-action="room-save" data-orig="${isEdit ? esc(r.n) : ""}">Save Chamber</button>
          ${isEdit && r.s !== "occ" ? `<button class="btn sm danger full" type="button" data-action="room-del" data-room="${esc(r.n)}">Remove Chamber</button>` : ""}
        </div>
      `);
      return;
    }

    if (act === "room-save") {
      const orig = String(actEl.dataset.orig || "");
      const n = String(document.getElementById("rm-num")?.value || "").trim();
      const t = String(document.getElementById("rm-type")?.value || "").trim();
      const rateInput = String(document.getElementById("rm-rate")?.value || "").trim();
      const rate = Number(rateInput);
      if (!n || !t || !rateInput || !Number.isFinite(rate) || rate <= 0) {
        toast("Enter a room number, room type, and a valid positive nightly rate."); return;
      }
      const normalizedNumber = value => String(value).trim().toLocaleLowerCase("en-US");
      const duplicate = S.rooms.find(room => normalizedNumber(room.n) === normalizedNumber(n) && String(room.n) !== orig);
      if (duplicate) { toast("Room " + n + " already exists."); return; }

      const existing = orig ? getRoom(orig) : null;
      if (orig && !existing) { toast("This room no longer exists. Refresh the Rooms section and try again."); return; }
      if (existing && String(existing.n) !== n &&
          S.bookings.some(booking => String(booking.room) === orig)) {
        toast("Room number cannot be changed because booking history references this room. Update its type or rate instead.");
        return;
      }
      const selectedStatus = document.getElementById("rm-status")?.value;
      if (selectedStatus && !["ready", "clean", "out"].includes(selectedStatus)) {
        toast("Choose a valid room status."); return;
      }
      if (selectedStatus === "out" && S.bookings.some(booking =>
        String(booking.room) === String(existing?.n || orig) && booking.st !== "done")) {
        toast("A room with an active reservation or stay cannot be marked out of service.");
        return;
      }

      const previousRooms = S.rooms.map(room => ({ ...room }));
      const previousAudit = S.audit.slice();
      if (!existing) {
        S.rooms.push({ n, t, r: rate, s: "ready" });
        addAudit("Room added", `Room ${n} · ${t}`);
      } else {
        existing.n = n;
        existing.t = t;
        existing.r = rate;
        if (selectedStatus) existing.s = selectedStatus;
        addAudit("Room updated", `Room ${existing.n} · ${t} · ${fmtMoney(rate)}`);
      }
      if (!(await persistMutation())) {
        S.rooms = previousRooms;
        S.audit = previousAudit;
        return;
      }
      closeModal();
      render();
      toast("Chamber saved");
      return;
    }

    if (act === "room-del") {
      const num = String(actEl.dataset.room || "");
      const existing = getRoom(num);
      if (!existing) { toast("This room no longer exists."); return; }
      if (S.bookings.some(booking => String(booking.room) === num && booking.st !== "done")) {
        toast("Room has active bookings.");
        return;
      }
      const previousRooms = S.rooms.slice();
      const previousAudit = S.audit.slice();
      S.rooms = S.rooms.filter(room => String(room.n) !== num);
      addAudit("Room removed", `Room ${num}`);
      if (!(await persistMutation())) {
        S.rooms = previousRooms;
        S.audit = previousAudit;
        return;
      }
      closeModal();
      render();
      toast("Chamber removed");
      return;
    }

    /* Dining Actions */
    if (act === "dining-select-table") { S.activeTable = Number(actEl.dataset.table); render(); return; }
    if (act === "dining-cat") { S.activeCat = actEl.dataset.cat; render(); return; }
    if (act === "dining-toggle-edit") { S.editMenu = !S.editMenu; render(); return; }

    if (act === "dining-add-item") {
      const dish = (S.menu[actEl.dataset.cat] || [])[Number(actEl.dataset.idx)], t = S.tables.find(x => Number(x.n) === Number(S.activeTable));
      const price = Number(dish?.price);
      if (!dish || !t || !dish.name || !Number.isFinite(price) || price <= 0) { toast("Invalid menu item or price."); return; }
      const old = t.o.map(x => ({ ...x })), line = t.o.find(x => x.name === dish.name);
      if (line) line.qty = Number(line.qty) + 1; else t.o.push({ name: dish.name, unit: price, qty: 1 });
      if (!(await persistMutation())) { t.o = old; return; }
      render(); toast(dish.name + " added to Table " + t.n); return;
    }

    if (act === "dining-sell-stock") {
      const item = S.inventory.find(x => x.n === actEl.dataset.name);
      const t = S.tables.find(x => Number(x.n) === Number(S.activeTable));
      if (!item || !t || item.q < 1) { toast("Out of stock"); return; }
      item.q--;
      S.stockLedger.unshift({ item: item.n, delta: -1, note: "Sold at Table " + t.n, at: new Date().toISOString() });
      const ex = t.o.find(x => x.name === item.n);
      if (ex) ex.qty++; else t.o.push({ name: item.n, unit: item.price, qty: 1 });
      render();
      toast(`${item.n} added (${item.q} left in stock)`);
      return;
    }

    if (act === "dining-qty") {
      const t = S.tables.find(x => Number(x.n) === Number(S.activeTable)), idx = Number(actEl.dataset.idx), delta = Number(actEl.dataset.delta);
      if (!t || !Number.isInteger(idx) || ![-1, 1].includes(delta) || !t.o[idx]) return;
      const old = t.o.map(x => ({ ...x })), qty = Number(t.o[idx].qty);
      if (!Number.isSafeInteger(qty) || qty < 1) { toast("Invalid ticket quantity."); return; }
      if (qty === 1 && delta < 0) t.o.splice(idx, 1); else t.o[idx].qty = qty + delta;
      if (!(await persistMutation())) { t.o = old; return; }
      render(); return;
    }

    if (act === "dining-save-meta") {
      const t = S.tables.find(x => Number(x.n) === Number(S.activeTable)); if (!t) return;
      const guest = document.getElementById("dining-guest-name")?.value.trim() || "", phone = document.getElementById("dining-guest-phone")?.value.trim() || "", room = document.getElementById("dining-room-link")?.value || "";
      const booking = room ? S.bookings.find(b => b.st === "in" && String(b.room) === String(room)) : null;
      if (room && !booking) { toast("Selected room is no longer occupied."); return; }
      if (phone.length > 40) { toast("Phone number is too long."); return; }
      const old = { guest: t.guest, phone: t.phone, room: t.room };
      t.guest = booking ? booking.g : guest; t.phone = phone || (booking ? (getGuest(booking.g)?.ph || booking.ph || "") : ""); t.room = room;
      if (!(await persistMutation())) { Object.assign(t, old); return; }
      render(); toast("Ticket details saved"); return;
    }

    if (act === "dining-to-room") {
      const t = S.tables.find(x => Number(x.n) === Number(S.activeTable));
      const inHouse = S.bookings.filter(b => b.st === "in");
      if (!t || !t.o.length) return;
      if (!inHouse.length) { toast("No checked-in rooms available."); return; }
      const sum = t.o.reduce((s, x) => s + x.unit * x.qty, 0);
      openModal("Post Dining Ticket to Room", `Table ${t.n} · ${fmtMoney(sum)}`, `
        <div class="list-rows">
          ${inHouse.map(b => `
            <div class="list-item">
              <div class="item-main"><strong>Room ${esc(b.room)} · ${esc(b.g)}</strong><small>Current folio balance ${fmtMoney(bookingDue(b))}</small></div>
              <button class="btn sm" type="button" data-action="dining-post-room-go" data-id="${esc(b.id)}">Post ${fmtMoney(sum)}</button>
            </div>
          `).join("")}
        </div>
      `);
      return;
    }

    if (act === "dining-post-room-go") {
      const b = getBooking(actEl.dataset.id), t = S.tables.find(x => Number(x.n) === Number(S.activeTable));
      if (!b || b.st !== "in" || !t || !Array.isArray(t.o) || !t.o.length) { toast("The selected room stay or dining ticket is no longer active."); return; }
      const items = t.o.map(x => ({ name: String(x.name || ""), unit: Number(x.unit), qty: Number(x.qty) }));
      if (items.some(x => !x.name || !Number.isFinite(x.unit) || x.unit <= 0 || !Number.isSafeInteger(x.qty) || x.qty < 1)) { toast("Ticket contains an invalid item; posting was blocked."); return; }
      const sum = items.reduce((total, x) => total + x.unit * x.qty, 0);
      if (!Number.isFinite(sum) || sum <= 0) { toast("Dining ticket total is invalid."); return; }
      const oldCharges = (b.ch || []).slice(), oldOrders = t.o.map(x => ({ ...x })), oldSales = S.sales.slice(), oldAudit = S.audit.slice();
      b.ch = Array.isArray(b.ch) ? b.ch : [];
      items.forEach(x => b.ch.push({ l: "Dining · " + x.name + (x.qty > 1 ? " (x" + x.qty + ")" : ""), a: x.unit * x.qty, c: "din" }));
      S.sales.push({ id: "RP-" + Date.now() + "-" + (S.sales.length + 1), t: t.n, guest: b.g, phone: "", items, a: sum, m: "Posted to Room " + b.room, at: new Date().toISOString(), status: "paid", postedToHotel: true });
      t.o = []; addAudit("Dining charged to room", "Room " + b.room + " · " + fmtMoney(sum));
      if (!(await persistMutation())) { b.ch = oldCharges; t.o = oldOrders; S.sales = oldSales; S.audit = oldAudit; return; }
      closeModal(); render(); toast("Posted " + fmtMoney(sum) + " to Room " + b.room); return;
    }

    if (act === "dining-upi-settle") {
      const t = S.tables.find(x => Number(x.n) === Number(S.activeTable));
      if (!t || !t.o.length) return;
      const sum = t.o.reduce((s, x) => s + x.unit * x.qty, 0);
      S.tab = "upi";
      createUpiSession({ kind: "restaurant", tableId: t.n, guestName: t.guest || ("Table " + t.n + " Guest"), amount: sum, note: "Dining Table " + t.n });
      return;
    }

    if (act === "rest-receipt") {
      const s = S.sales.find(x => x.id === actEl.dataset.sale);
      if (!s) return;
      openThermalModal("DINING RECEIPT", s.guest || "Walk-in", s.t ? "Table " + s.t : "", s.id, (s.items || []).map(x => [`${x.name} x${x.qty}`, x.unit * x.qty]), s.a, s.a, 0);
      return;
    }

    if (act === "dining-add-table") {
      const nextNum = Math.max(0, ...S.tables.map(t => Number(t.n) || 0)) + 1;
      openModal("Add Dining Table", "", `
        <label class="fld"><span>Table Number</span><input id="dt-n" type="number" min="1" value="${nextNum}"></label>
        <label class="fld"><span>Seats</span><input id="dt-s" type="number" min="1" max="30" value="4"></label>
        <button class="btn full" type="button" data-action="dining-save-table">Add Table</button>
      `);
      return;
    }

    if (act === "dining-save-table") {
      const n = Number(document.getElementById("dt-n")?.value), seats = Number(document.getElementById("dt-s")?.value);
      if (!Number.isSafeInteger(n) || n < 1 || S.tables.some(t => Number(t.n) === n) || !Number.isSafeInteger(seats) || seats < 1 || seats > 30) { toast("Enter a unique positive table number and 1–30 seats."); return; }
      const oldTables = S.tables.slice(), oldActive = S.activeTable;
      S.tables.push({ n, s: seats, guest: "", phone: "", room: "", o: [] }); S.activeTable = n;
      if (!(await persistMutation())) { S.tables = oldTables; S.activeTable = oldActive; return; }
      closeModal(); render(); toast("Table " + n + " added"); return;
    }

    if (act === "dining-edit-table") {
      const t = S.tables.find(x => Number(x.n) === Number(actEl.dataset.table));
      if (!t) return;
      openModal("Edit Table " + t.n, "", `
        <label class="fld"><span>Seats</span><input id="dt-es" type="number" min="1" max="30" value="${t.s}"></label>
        <div class="row-wrap">
          <button class="btn full" type="button" data-action="dining-update-table" data-table="${t.n}">Save</button>
          <button class="btn sm danger full" type="button" data-action="dining-del-table" data-table="${t.n}">Remove Table</button>
        </div>
      `);
      return;
    }

    if (act === "dining-update-table") {
      const t = S.tables.find(x => Number(x.n) === Number(actEl.dataset.table)), seats = Number(document.getElementById("dt-es")?.value);
      if (!t || !Number.isSafeInteger(seats) || seats < 1 || seats > 30) { toast("Enter a valid seating capacity from 1 to 30."); return; }
      const oldSeats = t.s; t.s = seats;
      if (!(await persistMutation())) { t.s = oldSeats; return; }
      closeModal(); render(); toast("Table updated"); return;
    }

    if (act === "dining-del-table") {
      const n = Number(actEl.dataset.table);
      const t = S.tables.find(x => x.n === n);
      if (t && t.o.length) { toast("Settle open ticket before removing table."); return; }
      if (S.tables.length <= 1) { toast("Keep at least one table."); return; }
      const oldTables = S.tables.slice(), oldActive = S.activeTable;
      S.tables = S.tables.filter(x => x.n !== n); S.activeTable = S.tables[0].n;
      if (!(await persistMutation())) { S.tables = oldTables; S.activeTable = oldActive; return; }
      closeModal(); render(); toast("Table removed");
      return;
    }

    if (act === "dining-add-cat") {
      openModal("Add Menu Category", "", `
        <label class="fld"><span>Category Name</span><input id="dc-name" placeholder="e.g. Beverages"></label>
        <button class="btn full" type="button" data-action="dining-save-cat">Add Category</button>
      `);
      return;
    }

    if (act === "dining-save-cat") {
      const name = document.getElementById("dc-name")?.value.trim() || "";
      if (!name || name.length > 60 || Object.keys(S.menu).some(x => x.toLowerCase() === name.toLowerCase())) { toast("Enter a unique category name (maximum 60 characters)."); return; }
      const oldMenu = { ...S.menu }, oldCategory = S.activeCat; S.menu[name] = []; S.activeCat = name;
      if (!(await persistMutation())) { S.menu = oldMenu; S.activeCat = oldCategory; return; }
      closeModal(); render(); toast("Category added"); return;
    }

    if (act === "dining-add-dish") {
      openModal("Add Dish", `Category: ${esc(S.activeCat)}`, `
        <label class="fld"><span>Dish Name</span><input id="dd-name" placeholder="e.g. Dal Makhani"></label>
        <label class="fld"><span>Description</span><input id="dd-desc" placeholder="Short description"></label>
        <label class="fld"><span>Price (${esc(cur())})</span><input id="dd-price" type="number" min="0" value="350"></label>
        <button class="btn full" type="button" data-action="dining-save-dish">Add to Menu</button>
      `);
      return;
    }

    if (act === "dining-save-dish") {
      const name = document.getElementById("dd-name")?.value.trim() || "", desc = document.getElementById("dd-desc")?.value.trim() || "";
      const raw = document.getElementById("dd-price")?.value.trim() || "", price = Number(raw), category = S.activeCat;
      if (!name || name.length > 120 || desc.length > 500 || !raw || !Number.isFinite(price) || price <= 0 || !Array.isArray(S.menu[category])) { toast("Enter a dish name, description within 500 characters, and a positive valid price."); return; }
      if (S.menu[category].some(x => String(x.name).toLowerCase() === name.toLowerCase())) { toast("A dish with this name already exists in this category."); return; }
      const oldList = S.menu[category].slice(); S.menu[category].push({ name, price, desc });
      if (!(await persistMutation())) { S.menu[category] = oldList; return; }
      closeModal(); render(); toast("Dish added"); return;
    }

    if (act === "dining-del-dish") {
      const category = actEl.dataset.cat, list = S.menu[category], idx = Number(actEl.dataset.idx);
      if (!Array.isArray(list) || !Number.isInteger(idx) || idx < 0 || idx >= list.length) return;
      const oldList = list.slice(); list.splice(idx, 1);
      if (!(await persistMutation())) { S.menu[category] = oldList; return; }
      render(); toast("Dish removed"); return;
    }

    /* Aurelia UPI Actions */
    if (act === "upi-create-folio") {
      const b = getBooking(actEl.dataset.id);
      if (!b) return;
      window.openAureliaUpiForFolio?.(b.id);
      return;
    }

    if (act === "upi-create-table") {
      const t = S.tables.find(x => Number(x.n) === Number(actEl.dataset.table));
      if (!t || !t.o.length) return;
      window.openAureliaUpiForDining?.(t.n);
      return;
    }
    if (act === "upi-cash-table") {
      const t = S.tables.find(x => Number(x.n) === Number(actEl.dataset.table));
      if (!t || !t.o.length) return;
      S.activeTable = Number(t.n);
      openManualDiningPaymentModal();
      return;
    }

    if (act === "upi-new-session") {
      if (window.AureliaUPI) window.AureliaUPI.openCollection({ kind: "general", guestName: "Walk-in payer", note: "Aurelia PMS collection" });
      else toast("Aurelia UPI payment desk is still loading.");
      return;
    }

    if (act === "upi-save-standalone") {
      const name = document.getElementById("us-name").value.trim() || "Walk-in Payer";
      const amt = Number(document.getElementById("us-amt").value);
      const note = document.getElementById("us-note").value.trim();
      if (!(amt > 0)) { toast("Enter a valid positive amount."); return; }
      createUpiSession({ kind: "standalone", guestName: name, amount: amt, note });
      return;
    }

    if (act === "upi-whatsapp-send") { shareFolioPaymentToWhatsApp(actEl.dataset.id); return; }
    if (act === "upi-open-intent") { openUpiIntentModal(actEl.dataset.id); return; }
    if (act === "upi-verify-modal") { openUpiVerifyModal(actEl.dataset.id); return; }
    if (act === "upi-commit-verify") {
      if (!document.getElementById("upi-manual-confirm").checked) { toast("Confirm that bank credit was verified manually."); return; }
      const utr = document.getElementById("upi-utr-input").value.trim();
      if (utr && !/^[A-Z0-9]{8,30}$/i.test(utr)) { toast("If supplied, the UTR must contain 8–30 letters or digits."); return; }
      commitUpiVerification(actEl.dataset.id, utr);
      return;
    }

    if (act === "upi-cancel-session") {
      const s = S.upiSessions.find(x => x.id === actEl.dataset.id);
      if (s) { s.status = "CANCELLED"; addAudit("UPI session cancelled", s.id); render(); toast("Session cancelled"); }
      return;
    }

    if (act === "upi-log-alert") {
      openModal("Log Incoming UPI Alert", "Record an incoming bank/UPI notification for manual matching", `
        <label class="fld"><span>Amount (${esc(cur())})</span><input id="ua-amt" type="number" min="1" placeholder="e.g. 5000"></label>
        <label class="fld"><span>Payer Name</span><input id="ua-payer" placeholder="Sender name"></label>
        <label class="fld"><span>UTR Reference</span><input id="ua-utr" placeholder="12-digit UTR"></label>
        <button class="btn full" type="button" data-action="upi-save-alert">Add to Observer Log</button>
      `);
      return;
    }

    if (act === "upi-save-alert") {
      const amt = Number(document.getElementById("ua-amt").value);
      if (!(amt > 0)) { toast("Enter a valid amount."); return; }
      S.upiAlerts.unshift({
        id: "SIG-" + String(Date.now()).slice(-4),
        app: "UPI Alert",
        amount: amt,
        payer: document.getElementById("ua-payer").value.trim() || "Unknown Payer",
        utr: document.getElementById("ua-utr").value.trim(),
        at: new Date().toISOString(),
        status: "OPEN"
      });
      closeModal();
      render();
      toast("Alert added to reconciliation queue");
      return;
    }

    if (act === "upi-match-alert") {
      const al = S.upiAlerts.find(x => x.id === actEl.dataset.alert);
      if (!al) return;
      const active = S.upiSessions.filter(s => s.status === "ACTIVE");
      const exact = active.find(s => Math.abs(s.amount - al.amount) < 0.01);
      if (exact) {
        openUpiVerifyModal(exact.id, al.utr);
      } else {
        openModal("Reconcile Alert", `${fmtMoney(al.amount)} · UTR ${esc(al.utr || "—")}`, `
          <p class="muted">No active collection session matches ${fmtMoney(al.amount)} exactly. Create a session for the target folio or mark this alert reviewed.</p>
          <button class="btn full ghost" type="button" data-action="upi-dismiss-alert" data-alert="${esc(al.id)}">Mark Alert Reviewed</button>
        `);
      }
      return;
    }

    if (act === "upi-dismiss-alert") {
      const al = S.upiAlerts.find(x => x.id === actEl.dataset.alert);
      if (al) al.status = "RECONCILED";
      closeModal();
      render();
      toast("Alert marked reconciled");
      return;
    }

    /* Guests CRUD */
    if (act === "guest-new" || act === "guest-edit") {
      const idx = act === "guest-edit" ? Number(actEl.dataset.idx) : -1;
      const g = idx >= 0 ? S.guests[idx] : { n: "", ph: "", em: "", idt: ID_TYPES[0], idn: "", occ: [], veh: [] };
      openModal(idx >= 0 ? "Edit Guest Profile" : "Add Guest Profile", "", `
        <label class="fld"><span>Full Name</span><input id="gp-n" value="${esc(g.n)}"></label>
        <div class="grid g2">
          <label class="fld"><span>Phone</span><input id="gp-ph" type="tel" value="${esc(g.ph)}"></label>
          <label class="fld"><span>Email</span><input id="gp-em" type="email" value="${esc(g.em)}"></label>
        </div>
        <div class="grid g2">
          <label class="fld"><span>ID Type</span><select id="gp-idt">${ID_TYPES.map(t => `<option ${g.idt === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
          <label class="fld"><span>ID Number</span><input id="gp-idn" value="${esc(g.idn)}"></label>
        </div>
        <button class="btn full" type="button" data-action="guest-save" data-idx="${idx}">Save Guest</button>
      `);
      return;
    }

    if (act === "guest-whatsapp") { guestWhatsAppAction(actEl.dataset.phone, actEl.dataset.name); return; }
    if (act === "guest-save") {
      const idx = Number(actEl.dataset.idx);
      const current = Number.isInteger(idx) && idx >= 0 ? S.guests[idx] : null;
      if (idx >= 0 && !current) { toast("This guest profile no longer exists. Refresh and try again."); return; }
      const n = String(document.getElementById("gp-n")?.value || "").trim();
      const ph = String(document.getElementById("gp-ph")?.value || "").trim();
      const em = String(document.getElementById("gp-em")?.value || "").trim();
      const idt = String(document.getElementById("gp-idt")?.value || "");
      const idn = String(document.getElementById("gp-idn")?.value || "").trim();
      if (!n || n.length > 100) { toast("Enter a guest name (maximum 100 characters)."); return; }
      if (ph && (ph.length < 7 || ph.length > 20 || [...ph].some(char => !"+0123456789() -".includes(char)))) { toast("Enter a valid guest phone number."); return; }
      if (em && (em.length > 254 || em.indexOf("@") <= 0 || em.lastIndexOf(".") <= em.indexOf("@") + 1 || /\s/.test(em))) { toast("Enter a valid guest email address."); return; }
      if (!ID_TYPES.includes(idt) || idn.length > 80 || (idn && !idt)) { toast("Choose a valid ID type and ID number."); return; }
      const duplicate = S.guests.find((guest, guestIndex) => guestIndex !== idx && String(guest.n || "").trim().toLowerCase() === n.toLowerCase());
      if (duplicate) { toast("A guest with this name already exists. Edit the existing profile instead."); return; }
      if (current && current.n !== n && S.bookings.some(booking => booking.g === current.n)) {
        toast("Guest name cannot be changed while booking history references it. Keep the existing name and update the remaining details.");
        return;
      }
      const previousGuests = S.guests.map(guest => ({ ...guest, occ: Array.isArray(guest.occ) ? guest.occ.map(item => ({ ...item })) : [], veh: Array.isArray(guest.veh) ? guest.veh.map(item => ({ ...item })) : [] }));
      const previousAudit = S.audit.slice();
      const rec = { n, ph, em, idt, idn, occ: current?.occ || [], veh: current?.veh || [] };
      if (current) S.guests[idx] = rec; else S.guests.unshift(rec);
      addAudit("Guest saved", n);
      if (!(await persistMutation())) { S.guests = previousGuests; S.audit = previousAudit; return; }
      closeModal(); render(); toast("Guest profile saved"); return;
    }

    /* Housekeeping */
    if (act === "hk-status") {
      const r = getRoom(actEl.dataset.room), next = String(actEl.dataset.status || "");
      if (!r || !["ready", "clean", "out"].includes(next)) { toast("Room or housekeeping status is invalid."); return; }
      if (r.s === "occ" || S.bookings.some(booking => String(booking.room) === String(r.n) && booking.st === "in")) {
        toast("An occupied room cannot be changed from Housekeeping."); return;
      }
      if (next === "out" && S.bookings.some(booking => String(booking.room) === String(r.n) && booking.st !== "done")) {
        toast("A room with an active reservation or stay cannot be placed out of service."); return;
      }
      if (r.s === next) { toast("Room already has this housekeeping status."); return; }
      const previousRooms = S.rooms.map(room => ({ ...room })), previousAudit = S.audit.slice();
      const oldStatus = r.s; r.s = next;
      addAudit("Housekeeping", `Room ${r.n} → ${next}`);
      if (!(await persistMutation())) { S.rooms = previousRooms; S.audit = previousAudit; return; }
      render(); toast(`Room ${r.n} marked ${next}`); return;
    }

    /* Inventory */
    if (act === "inv-new") {
      openModal("Add Stock Item", "", `
        <label class="fld"><span>Item Name</span><input id="in-n" placeholder="e.g. Herbal Tea Box"></label>
        <div class="grid g2">
          <label class="fld"><span>Opening Quantity</span><input id="in-q" type="number" min="0" value="10"></label>
          <label class="fld"><span>Reorder Level</span><input id="in-ro" type="number" min="0" value="4"></label>
        </div>
        <div class="grid g2">
          <label class="fld"><span>Unit Cost (${esc(cur())})</span><input id="in-u" type="number" min="0" value="120"></label>
          <label class="fld"><span>POS Sell Price (optional)</span><input id="in-p" type="number" min="0" value="0"></label>
        </div>
        <button class="btn full" type="button" data-action="inv-save">Add Item</button>
      `);
      return;
    }

    if (act === "inv-save") {
      const n = String(document.getElementById("in-n")?.value || "").trim();
      const raw = ["in-q", "in-ro", "in-u", "in-p"].map(id => String(document.getElementById(id)?.value ?? "").trim());
      const [q, ro, u, p] = raw.map(Number);
      if (!n || n.length > 100) { toast("Enter an item name (maximum 100 characters)."); return; }
      if (S.inventory.some(item => String(item.n || "").trim().toLowerCase() === n.toLowerCase())) { toast("This stock item already exists."); return; }
      if (raw.some(value => value === "") || !Number.isSafeInteger(q) || q < 0 || q > 1000000 || !Number.isSafeInteger(ro) || ro < 0 || ro > 1000000 || !Number.isFinite(u) || u < 0 || u > 10000000 || !Number.isFinite(p) || p < 0 || p > 10000000) {
        toast("Enter valid stock quantities and non-negative unit prices within the allowed limits."); return;
      }
      const previousInventory = S.inventory.slice(), previousLedger = S.stockLedger.slice(), previousAudit = S.audit.slice();
      S.inventory.unshift({ n, q, ro, u: Math.round(u * 100) / 100, price: Math.round(p * 100) / 100, sellable: p > 0 });
      S.stockLedger.unshift({ item: n, delta: q, note: "Opening stock", at: new Date().toISOString() });
      addAudit("Stock item added", n + " · Opening quantity " + q);
      if (!(await persistMutation())) { S.inventory = previousInventory; S.stockLedger = previousLedger; S.audit = previousAudit; return; }
      closeModal(); render(); toast("Stock item added"); return;
    }

    if (act === "inv-adjust") {
      const idx = Number(actEl.dataset.idx), dir = Number(actEl.dataset.dir);
      const x = S.inventory[idx];
      if (!x) return;
      openModal(dir > 0 ? "Purchase Stock" : "Issue Stock", x.n, `
        <label class="fld"><span>Quantity</span><input id="ia-q" type="number" min="1" value="1"></label>
        <button class="btn full" type="button" data-action="inv-adjust-go" data-idx="${idx}" data-dir="${dir}">Confirm</button>
      `);
      return;
    }

    if (act === "inv-adjust-go") {
      const idx = Number(actEl.dataset.idx), dir = Number(actEl.dataset.dir);
      const x = S.inventory[idx], raw = String(document.getElementById("ia-q")?.value || "").trim(), q = Number(raw);
      if (!x || ![-1, 1].includes(dir) || !raw || !Number.isSafeInteger(q) || q <= 0 || q > 1000000) { toast("Enter a valid whole-number quantity."); return; }
      if (dir < 0 && q > Number(x.q)) { toast(`Only ${x.q} in stock.`); return; }
      if (dir > 0 && Number(x.q) + q > 1000000) { toast("Stock quantity exceeds the supported limit."); return; }
      const previousInventory = S.inventory.map(item => ({ ...item })), previousLedger = S.stockLedger.slice(), previousAudit = S.audit.slice();
      x.q = Number(x.q) + dir * q;
      S.stockLedger.unshift({ item: x.n, delta: dir * q, note: dir > 0 ? "Purchase" : "Issued", at: new Date().toISOString() });
      addAudit(dir > 0 ? "Stock purchased" : "Stock issued", x.n + " · " + q);
      if (!(await persistMutation())) { S.inventory = previousInventory; S.stockLedger = previousLedger; S.audit = previousAudit; return; }
      closeModal(); render(); toast(`Updated ${x.n} (${x.q} remaining)`); return;
    }

    if (act === "inv-del") {
      const idx = Number(actEl.dataset.idx), item = S.inventory[idx];
      if (!item) return;
      if (S.stockLedger.some(entry => String(entry.item) === String(item.n))) { toast("This item has stock movement history and cannot be removed. Keep it for audit and valuation continuity."); return; }
      if (S.menu && Object.values(S.menu).some(rows => Array.isArray(rows) && rows.some(row => String(row.inventoryItem || row.stockItem || "") === String(item.n)))) {
        toast("This item is linked to a menu entry and cannot be removed."); return;
      }
      const previousInventory = S.inventory.slice(), previousAudit = S.audit.slice();
      S.inventory.splice(idx, 1); addAudit("Stock item removed", item.n);
      if (!(await persistMutation())) { S.inventory = previousInventory; S.audit = previousAudit; return; }
      render(); toast("Stock item removed"); return;
    }

    /* Expenses */
    if (act === "exp-new") {
      openModal("Record Expense", "", `
        <label class="fld"><span>Description</span><input id="ex-t" placeholder="e.g. Fresh linen purchase"></label>
        <label class="fld"><span>Category</span><select id="ex-c"><option>Kitchen</option><option>Utilities</option><option>Staff</option><option>Maintenance</option><option>Other</option></select></label>
        <label class="fld"><span>Amount (${esc(cur())})</span><input id="ex-a" type="number" min="1"></label>
        <button class="btn full" type="button" data-action="exp-save">Save Expense</button>
      `);
      return;
    }

    if (act === "exp-save") {
      const t = String(document.getElementById("ex-t")?.value || "").trim();
      const c = String(document.getElementById("ex-c")?.value || "");
      const raw = String(document.getElementById("ex-a")?.value || "").trim(), amount = Number(raw);
      if (!t || t.length > 120 || !["Kitchen", "Utilities", "Staff", "Maintenance", "Other"].includes(c) || !raw || !Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
        toast("Enter a description, valid category and expense amount up to ₹1 crore."); return;
      }
      const a = Math.round(amount * 100) / 100;
      const previousExpenses = S.expenses.slice(), previousAudit = S.audit.slice();
      const id = "EXP-" + Date.now() + "-" + String(S.expenses.length + 1);
      S.expenses.unshift({ id, t, c, a, v: false, at: new Date().toISOString() });
      addAudit("Expense recorded", `${t} · ${fmtMoney(a)}`);
      if (!(await persistMutation())) { S.expenses = previousExpenses; S.audit = previousAudit; return; }
      closeModal(); render(); toast("Expense saved"); return;
    }

    if (act === "exp-void") {
      const ex = S.expenses.find(e => String(e.id) === String(actEl.dataset.id));
      if (!ex) return;
      if (ex.v) { toast("Expense is already voided."); return; }
      const previousExpenses = S.expenses.map(item => ({ ...item })), previousAudit = S.audit.slice();
      ex.v = true; ex.voidedAt = new Date().toISOString();
      addAudit("Expense voided", ex.t);
      if (!(await persistMutation())) { S.expenses = previousExpenses; S.audit = previousAudit; return; }
      render(); toast("Expense voided"); return;
    }

    /* Exports */
    if (act === "export-csv") {
      const m = computeFinancials();
      const kind = actEl.dataset.kind;
      if (kind === "pl") {
        downloadCsv("aurelia-profit-and-loss.csv", [
          [S.settings.name + " — Management Profit & Loss"],
          ["Generated", new Date().toISOString()],
          ["Particulars", "Amount (" + cur() + ")"],
          ["Room Revenue", m.rooms],
          ["Dining Revenue", m.dining],
          ["Extras", m.extras],
          ["Cancellation Retention", m.retention],
          ["Less Discounts", -m.discounts],
          ["Total Revenue", m.totalRevenue],
          ["Less Operating Expenses", -m.expenses],
          ["Estimated Operating Profit", m.profit]
        ]);
      } else if (kind === "bs") {
        downloadCsv("aurelia-balance-sheet-schedule.csv", [
          [S.settings.name + " — Provisional Balance Sheet Schedule"],
          ["Generated", new Date().toISOString()],
          ["Line Item", "Amount (" + cur() + ")"],
          ["Recorded Collections (Cash/Bank Proxy)", m.collected],
          ["Guest Receivables", m.receivables],
          ["Inventory Valuation", m.stockVal],
          ["Total Provisional Current Assets", m.collected + m.receivables + m.stockVal],
          ["Refunds Payable Liability", m.refundsPayable]
        ]);
      } else {
        const rows = [["Date", "Reference", "Account", "Debit", "Credit"]];
        S.financialLedger.forEach(e => e.lines.forEach(l => rows.push([e.at, e.ref, l.account, l.debit || 0, l.credit || 0])));
        downloadCsv("aurelia-cancellation-journal.csv", rows);
      }
      return;
    }

    /* Settings & Backup */
    if (act === "clear-property-logo") {
      const previousSettings = { ...S.settings };
      const previousAudit = S.audit.slice();
      S.settings.logoDataUrl = "";
      addAudit("Property branding updated", "Property logo removed");
      if (!(await persistMutation())) {
        S.settings = previousSettings;
        S.audit = previousAudit;
        return;
      }
      render();
      toast("Property logo removed.");
      return;
    }

    if (act === "save-settings") {
      const upi = document.getElementById("set-upi").value.trim();
      const gstRaw = String(document.getElementById("set-gst")?.value || "").trim();
      const gst = Number(gstRaw);
      const cin = String(document.getElementById("set-cin")?.value || "14:00");
      const cout = String(document.getElementById("set-cout")?.value || "11:00");
      const validClock = value => value.length === 5 && value[2] === ":" && [...value.slice(0, 2), ...value.slice(3)].every(char => char >= "0" && char <= "9") && Number(value.slice(0, 2)) <= 23 && Number(value.slice(3)) <= 59;
      if (gstRaw === "" || !Number.isFinite(gst) || gst < 0 || gst > 50 || !validClock(cin) || !validClock(cout)) {
        toast("Enter a GST rate from 0 to 50 and valid check-in / check-out times."); return;
      }
      if (upi && !/^[^\s@]+@[^\s@]+$/.test(upi)) { toast("Enter a valid UPI ID (e.g. hotel@bank)."); return; }
      const currentUpi = String(S.settings.upi || "").trim();
      if (upi !== currentUpi) {
        const upiModule = window.AureliaUPI;
        if (!upiModule || typeof upiModule.refresh !== "function" ||
            typeof upiModule.isNativeStorageAvailable !== "function" ||
            !upiModule.isNativeStorageAvailable()) {
          toast("The receiving UPI ID can only be changed in the installed Aurelia Android app after encrypted payment storage is available. HTML preview changes are not saved.");
          return;
        }
        try {
          await upiModule.refresh();
        } catch (error) {
          toast("Encrypted Aurelia UPI storage could not be verified. Unlock device storage and try again.");
          return;
        }
        const upiState = upiModule.getState?.();
        const hasOpenUpiRequests = (upiState?.sessions || []).some(row => ["CREATED", "QUEUED", "ACTIVE", "PROCESSING", "OBSERVED", "REVIEW_REQUIRED"].includes(row.status));
        if (!upiState?.loaded || upiState?.storageError) {
          toast("Encrypted Aurelia UPI payment storage is locked or unavailable. The receiving UPI ID was not changed.");
          return;
        }
        if (hasOpenUpiRequests) {
          toast("Resolve all active and queued Aurelia UPI requests before changing the receiving UPI ID.");
          return;
        }
      }
      let propertyLogoDataUrl = String(S.settings.logoDataUrl || "");
      const logoFile = document.getElementById("set-logo")?.files?.[0];
      if (logoFile) {
        try { propertyLogoDataUrl = await optimizePropertyLogo(logoFile); }
        catch (error) { toast(error?.message || "Property logo could not be processed."); return; }
      }
      const bookingApiUrlInput = document.getElementById("set-booking-api-url")?.value || "";
      const validatedApiUrl = validatedBookingApiBaseUrl(bookingApiUrlInput);
      if (bookingApiUrlInput.trim() && !validatedApiUrl) { toast("Booking API URL must be HTTPS and must not contain credentials, query strings or fragments."); return; }
      const previousSettings = { ...S.settings };
      const previousAudit = S.audit.slice();
      S.settings.name = document.getElementById("set-name").value.trim() || "Aurelia PMS";
      S.settings.tag = document.getElementById("set-tag").value.trim();
      S.settings.phone = document.getElementById("set-phone").value.trim();
      S.settings.tax = document.getElementById("set-tax").value.trim();
      S.settings.addr = document.getElementById("set-addr").value.trim();
      S.settings.upi = upi;
      S.settings.logoDataUrl = propertyLogoDataUrl;
      S.settings.bookingApiEnabled = document.getElementById("set-booking-api-enabled")?.value === "true";
      S.settings.bookingApiUrl = validatedApiUrl;
      S.settings.bookingApiKey = validatedApiUrl ? String(document.getElementById("set-booking-api-key")?.value || "").trim() : "";
      S.settings.bookingApiIncludeCurrent = !!document.getElementById("set-booking-api-current")?.checked;
      S.settings.bookingApiIncludePast = !!document.getElementById("set-booking-api-past")?.checked;
      S.settings.gst = gst;
      S.settings.checkInTime = cin;
      S.settings.checkOutTime = cout;
      addAudit("Settings updated", "Property identity saved");
      if (!(await persistMutation())) {
        S.settings = previousSettings;
        S.audit = previousAudit;
        toast("Property identity was not saved. Existing device data has been preserved.");
        return;
      }
      render();
      toast("Property identity saved");
      return;
    }

    if (act === "save-rest-settings") {
      const name = String(document.getElementById("rset-name")?.value || "").trim();
      const phone = String(document.getElementById("rset-phone")?.value || "").trim();
      const addr = String(document.getElementById("rset-addr")?.value || "").trim();
      if (name.length > 100 || phone.length > 30 || addr.length > 240) { toast("Restaurant details exceed the supported length."); return; }
      const previousRestaurant = { ...S.restaurant }, previousAudit = S.audit.slice();
      S.restaurant.name = name || "The Dining Room"; S.restaurant.phone = phone; S.restaurant.addr = addr;
      addAudit("Settings updated", "Restaurant identity saved");
      if (!(await persistMutation())) { S.restaurant = previousRestaurant; S.audit = previousAudit; return; }
      render(); toast("Restaurant identity saved"); return;
    }

    if (act === "save-terms") {
      const terms = String(document.getElementById("set-terms")?.value || "").trim();
      if (terms.length > 12000) { toast("Guest terms must be 12,000 characters or fewer."); return; }
      const previousSettings = { ...S.settings }, previousAudit = S.audit.slice();
      S.settings.terms = terms; addAudit("Settings updated", "Guest terms saved");
      if (!(await persistMutation())) { S.settings = previousSettings; S.audit = previousAudit; return; }
      render(); toast("Guest terms saved"); return;
    }

    if (act === "toggle-auto") {
      const k = String(actEl.dataset.key || "");
      if (!Object.hasOwn(S.autopilot, k) || typeof S.autopilot[k] !== "boolean") { toast("Unknown automation setting."); return; }
      const previousAutopilot = { ...S.autopilot }, previousAudit = S.audit.slice();
      S.autopilot[k] = !S.autopilot[k]; addAudit("Automation setting changed", k + " · " + (S.autopilot[k] ? "Enabled" : "Disabled"));
      if (!(await persistMutation())) { S.autopilot = previousAutopilot; S.audit = previousAudit; return; }
      render(); return;
    }

    if (act === "backup-download") { downloadVerifiedBackup(); return; }
    if (act === "backup-device") { createNativeDeviceBackup(); return; }
    if (act === "backup-folder") { chooseNativeBackupFolder(); return; }
    if (act === "backup-recover") { recoverLatestNativeBackup(); return; }

    if (act === "booking-api-preview") { openBookingApiPreview(); return; }
    if (act === "booking-api-copy") { copyBookingApiJson(); return; }
    if (act === "booking-api-push") {
      pushBookingsToRemote().then(result => toast(result.ok ? "Booking feed pushed successfully." : (result.error || "Booking API push failed.")));
      return;
    }
    if (act === "health-check") {
      const missingRooms = S.bookings.filter(b => !getRoom(b.room)).length;
      openModal("System Health Check", "Integrity scan of local PMS records", `
        <div class="list-rows">
          <div class="list-item"><span>Chambers</span><span class="tag ready">${S.rooms.length} OK</span></div>
          <div class="list-item"><span>Bookings</span><span class="tag ready">${S.bookings.length} OK</span></div>
          <div class="list-item"><span>Guest Profiles</span><span class="tag ready">${S.guests.length} OK</span></div>
          <div class="list-item"><span>Orphan Room References</span><span class="tag ${missingRooms ? "out" : "ready"}">${missingRooms || "None"}</span></div>
          <div class="list-item"><span>Aurelia UPI VPA</span><span class="tag ${S.settings.upi ? "ready" : "clean"}">${S.settings.upi ? "Configured" : "Not Set"}</span></div>
        </div>
      `);
      return;
    }

  });

  /* Change Handlers (Room Link in Dining + JSON Restore) */
  document.addEventListener("change", e => {
    if (e.target.id === "dining-room-link") {
      const t = S.tables.find(x => Number(x.n) === Number(S.activeTable));
      if (!t) return;
      const roomNum = e.target.value;
      t.room = roomNum;
      const b = S.bookings.find(x => String(x.room) === String(roomNum) && x.st === "in");
      if (b) {
        const g = getGuest(b.g);
        t.guest = b.g;
        t.phone = (g && g.ph) || "";
      } else {
        t.guest = "";
        t.phone = "";
      }
      render();
      return;
    }

    if (e.target.id === "restore-json-input") {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      file.text().then(async txt => {
        const parsed = JSON.parse(txt);
        if (parsed && parsed.integrity) {
          if (parsed.integrity.algorithm !== "SHA-256" ||
              await sha256Hex(JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== "integrity")))) !== parsed.integrity.digest) {
            throw new Error("Backup checksum does not match its contents.");
          }
        }
        const sourceData = parsed && parsed.data ? parsed.data : parsed;
        const data = sourceData && Array.isArray(sourceData.bookings) ? sourceData : migrateLegacyProjectState(sourceData);
        if (!validatePersistedState(data)) { toast("Invalid or incomplete Aurelia PMS backup file."); return; }
        const archive = parsed && parsed.photoArchive ? parsed.photoArchive : {};
        validatePhotoArchive(data, archive);
        if (Object.keys(archive).length && !nativeActionsAvailable()) throw new Error("This backup contains original guest ID photos. Restore it from the installed Android app to preserve those photos.");
        const previous = JSON.stringify(S);
        let previousPhotos = {};
        try {
          if (Object.keys(archive).length) {
            previousPhotos = await nativePhotoAction("photoArchive");
            await nativePhotoAction("photoRestore", { archive });
          }
          normalizeLoadedState(data);
          const saved = await saveState(true);
          if (!saved) throw new Error("Device storage did not verify the restored PMS records.");
          render();
          toast("Backup restored and saved to device.");
        } catch (restoreError) {
          try {
            normalizeLoadedState(JSON.parse(previous));
            if (Object.keys(archive).length) await nativePhotoAction("photoRestore", { archive: previousPhotos || {} });
            await saveState(true);
          } catch (rollbackError) { console.error("JSON restore rollback failed", rollbackError); }
          toast("Restore blocked; the previous workspace was retained where possible. " + String(restoreError.message || restoreError));
        }
      }).catch(error => toast("Could not restore JSON backup: " + String(error.message || error)));
      e.target.value = "";
    }
  });

  /* Static Header & Sidebar Listeners */
  document.getElementById("sb-new-booking").addEventListener("click", () => openNewBookingModal());
  document.getElementById("mobile-new-booking").addEventListener("click", () => openNewBookingModal());
  document.getElementById("btn-global-search").addEventListener("click", openGlobalSearch);
  document.getElementById("btn-theme-toggle").addEventListener("click", async () => {
    const previousTheme = S.settings.theme, previousAudit = S.audit.slice();
    S.settings.theme = previousTheme === "light" ? "dark" : "light";
    addAudit("Settings updated", "Display theme changed to " + S.settings.theme);
    if (!(await persistMutation())) { S.settings.theme = previousTheme; S.audit = previousAudit; return; }
    render();
  });
  document.addEventListener("keydown", e => {
    const modalRoot = document.getElementById("modal-root");
    if (modalRoot?.classList.contains("show")) {
      if (e.key === "Escape") { e.preventDefault(); closeModal(); return; }
      if (e.key === "Tab") {
        const focusable = [...modalRoot.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")].filter(node => !node.hidden && node.getClientRects().length);
        if (!focusable.length) { e.preventDefault(); document.getElementById("modal-panel").focus(); return; }
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === modalRoot)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      return;
    }
    if (e.key === "Escape") closeModal();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openGlobalSearch();
    }
  });

  window.addEventListener("storage", e => {
    if (e.key === STORAGE_KEY && e.newValue !== e.oldValue) {
      setPersistenceState("conflict", "This PMS data changed in another tab/window. Reload before making further changes to avoid overwriting newer records.");
    }
  });
  window.addEventListener("pagehide", () => { saveState(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveState(); });

  function updateClock() {
    const el = document.getElementById("topbar-clock");
    if (el) el.textContent = new Intl.DateTimeFormat("en-IN", { timeZone: IST_TZ, hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date()) + " IST";
  }

  function validatedBookingApiBaseUrl(value) {
    try {
      var parsed = new URL(String(value || "").trim());
      if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return "";
      parsed.search = ""; parsed.hash = "";
      return parsed.href.replace(/\/+$/, "");
    } catch (e) { return ""; }
  }
  function bookingApiCfg() {
    var settings = S.settings || {};
    var baseUrl = validatedBookingApiBaseUrl(settings.bookingApiUrl);
    return {
      enabled: !!settings.bookingApiEnabled && !!baseUrl,
      baseUrl: baseUrl,
      apiKey: baseUrl ? (settings.bookingApiKey || "") : "",
      includePast: settings.bookingApiIncludePast !== false,
      includeCurrent: settings.bookingApiIncludeCurrent !== false
    };
  }
  function bookingPublicView(booking) {
    if (!booking) return null;
    var guest = getGuest(booking.g) || {};
    var room = getRoom(booking.room) || {};
    var nights = Math.max(0, Number(booking.out || 0) - Number(booking.in || 0));
    return {
      bookingId: booking.id,
      status: booking.st,
      roomNumber: booking.room == null ? "" : String(booking.room),
      roomType: room.t || "",
      stay: {
        arrivalDate: ymd(Number(booking.in) || 0),
        departureDate: ymd(Number(booking.out) || 0),
        arrivalLabel: fmtDate(Number(booking.in) || 0),
        departureLabel: fmtDate(Number(booking.out) || 0),
        nights: nights,
        plannedCheckInTime: booking.checkInTime || null,
        plannedCheckOutTime: booking.checkOutTime || null,
        actualCheckInAt: booking.actualCheckInAt || null,
        actualCheckOutAt: booking.actualCheckOutAt || null
      },
      guest: {
        guestId: guest.id == null ? null : guest.id,
        name: guest.n || booking.g || "",
        phone: guest.ph || "",
        email: guest.em || "",
        vehicles: Array.isArray(guest.veh) ? guest.veh.map(function (v) { return { registration: v.reg || "", type: v.ty || "" }; }) : [],
        occupants: Array.isArray(guest.occ) ? guest.occ.map(function (o) { return { name: o.n || "", relation: o.rel || "" }; }) : []
      },
      _scope: "booking-guest-stay-contact-only"
    };
  }
  function listBookingsForApi(filter) {
    filter = filter || {};
    var cfg = bookingApiCfg();
    var out = S.bookings.slice().filter(function (booking) {
      if (booking.st === "done" && cfg.includePast === false) return false;
      if ((booking.st === "res" || booking.st === "in") && cfg.includeCurrent === false) return false;
      if (filter.status && booking.st !== filter.status) return false;
      if (filter.bookingId != null && String(booking.id) !== String(filter.bookingId)) return false;
      return true;
    }).map(bookingPublicView);
    out.sort(function (a, b) {
      var order = { in: 0, res: 1, done: 2 };
      var da = order[a.status] != null ? order[a.status] : 9;
      var db = order[b.status] != null ? order[b.status] : 9;
      return da - db || (Number(b.bookingId) || 0) - (Number(a.bookingId) || 0);
    });
    return {
      ok: true, scope: "booking-guest-stay-contact-only",
      generatedAt: new Date().toISOString(), count: out.length,
      currentCount: out.filter(function (x) { return x.status === "res" || x.status === "in"; }).length,
      pastCount: out.filter(function (x) { return x.status === "done"; }).length,
      bookings: out
    };
  }
  function getBookingForApi(id) {
    var result = listBookingsForApi({ bookingId: id });
    return result.bookings.length ? { ok: true, scope: result.scope, booking: result.bookings[0] } :
      { ok: false, error: "Booking not found", scope: result.scope };
  }
  async function pushBookingsToRemote() {
    var cfg = bookingApiCfg();
    if (!cfg.enabled || !cfg.baseUrl) return { ok: false, error: "Enable Booking API and configure an HTTPS base URL in Settings." };
    var feed = listBookingsForApi();
    var body = { scope: feed.scope, propertyName: S.settings.name || "", generatedAt: feed.generatedAt, bookings: feed.bookings };
    try {
      var headers = { "Content-Type": "application/json", Accept: "application/json" };
      if (cfg.apiKey) headers.Authorization = "Bearer " + cfg.apiKey;
      var response = await fetch(cfg.baseUrl + "/bookings/sync", { method: "POST", headers: headers, body: JSON.stringify(body) });
      var text = await response.text(), data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text.slice(0, 500) }; }
      if (!response.ok) return { ok: false, status: response.status, error: (data && data.error) || response.statusText };
      return { ok: true, status: response.status, data: data };
    } catch (error) { return { ok: false, error: String(error && error.message || error) }; }
  }
  function openBookingApiPreview() {
    var feed = listBookingsForApi();
    var rows = feed.bookings.slice(0, 40).map(function (b) {
      return '<div class="list-item"><span>#' + esc(String(b.bookingId)) + ' · ' + esc(String(b.status)) + ' · ' +
        esc(String(b.guest.name)) + ' · Room ' + esc(String(b.roomNumber)) + '</span><small>' +
        esc(String(b.stay.arrivalLabel)) + ' → ' + esc(String(b.stay.departureLabel)) + '</small></div>';
    }).join("");
    openModal("Booking API Preview", "Guest contact and stay data only · Government IDs, photos and financials excluded",
      '<div class="dim">Current: ' + feed.currentCount + ' · Past: ' + feed.pastCount + ' · Total: ' + feed.count + '</div>' +
      '<div class="list-rows" style="max-height:50vh;overflow:auto;margin:12px 0">' + (rows || '<div class="empty-state">No bookings</div>') + '</div>' +
      '<button class="btn full" type="button" data-action="booking-api-copy">Copy Safe Booking JSON</button>' +
      '<button class="btn full ghost" type="button" data-action="booking-api-push" style="margin-top:8px">Push to HTTPS Endpoint</button>');
  }
  async function copyBookingApiJson() {
    var text = JSON.stringify(listBookingsForApi(), null, 2);
    try { await navigator.clipboard.writeText(text); toast("Safe booking JSON copied."); }
    catch (e) { var area = document.createElement("textarea"); area.value = text; document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove(); toast("Safe booking JSON copied."); }
  }
  window.AureliaBookingApi = Object.freeze({
    validatedBookingApiBaseUrl: validatedBookingApiBaseUrl,
    bookingPublicView: bookingPublicView,
    listBookingsForApi: listBookingsForApi,
    getBookingForApi: getBookingForApi,
    pushBookingsToRemote: pushBookingsToRemote
  });

  const nativeActionsAvailable = () => !!(window.Capacitor?.Plugins?.AureliaNativeActions &&
    typeof window.Capacitor.Plugins.AureliaNativeActions.postMessage === "function");
  const nativeAction = action => {
    try {
      const api = window.Capacitor?.Plugins?.AureliaNativeActions;
      if (!api || typeof api.postMessage !== "function") return false;
      api.postMessage({ message: JSON.stringify(action) }).catch(error => console.error("Aurelia native action failed", error));
      return true;
    } catch (_) { return false; }
  };
  let pendingDeviceBackup = null, pendingBackupFolder = null, pendingDeviceRecovery = null, photoRequestSequence = 0;
  const pendingPhotoRequests = new Map();
  window.aureliaNativePhotoResult = (id, ok, payload) => {
    const pending = pendingPhotoRequests.get(String(id));
    if (!pending) return;
    pendingPhotoRequests.delete(String(id));
    if (ok) {
      if (pending.type === "photoArchive" && typeof payload === "string") {
        try { payload = JSON.parse(payload); } catch (error) { pending.reject(error); return; }
      }
      pending.resolve(payload);
    } else pending.reject(new Error(payload || "Native photo archive operation failed."));
  };
  function nativePhotoAction(type, extra = {}) {
    return new Promise((resolve, reject) => {
      if (!nativeActionsAvailable()) { reject(new Error("Native photo archive is available only in the Android app.")); return; }
      const requestId = "aurelia-photo-" + Date.now() + "-" + (++photoRequestSequence);
      pendingPhotoRequests.set(requestId, { resolve, reject, type });
      if (!nativeAction({ type, requestId, ...extra })) {
        pendingPhotoRequests.delete(requestId); reject(new Error("Could not contact native photo storage.")); return;
      }
      setTimeout(() => {
        const pending = pendingPhotoRequests.get(requestId);
        if (pending) { pendingPhotoRequests.delete(requestId); pending.reject(new Error("Native photo storage timed out.")); }
      }, 30000);
    });
  }
  function photoKeysIn(value, out = new Set(), seen = new Set()) {
    if (!value || typeof value !== "object" || seen.has(value)) return out;
    seen.add(value);
    if (!Array.isArray(value) && typeof value.imgKey === "string" && value.imgKey) out.add(value.imgKey);
    Object.values(value).forEach(child => photoKeysIn(child, out, seen));
    return out;
  }
  function validatePhotoArchive(data, archive) {
    const missing = [];
    for (const key of photoKeysIn(data)) if (typeof archive?.[key] !== "string" || !/^data:image\//i.test(archive[key])) missing.push(key);
    if (missing.length) throw new Error(missing.length + " original guest ID photo(s) are missing. Backup/restore was not completed.");
    if (archive && (typeof archive !== "object" || Array.isArray(archive))) throw new Error("Photo archive is invalid.");
    return true;
  }
  async function sha256Hex(value) {
    if (!window.crypto?.subtle || typeof TextEncoder !== "function") throw new Error("SHA-256 verification is unavailable in this WebView.");
    const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }
  async function createVerifiedBackupSnapshot() {
    const data = JSON.parse(JSON.stringify(S));
    const dataHash = await sha256Hex(JSON.stringify(data));
    let photoArchive = {};
    if (nativeActionsAvailable()) photoArchive = await nativePhotoAction("photoArchive");
    validatePhotoArchive(data, photoArchive || {});
    const snapshot = { v: 5, workspace: "aurelia-uploaded-pms", exportedAt: new Date().toISOString(), data, photoArchive: photoArchive || {} };
    snapshot.integrity = { algorithm: "SHA-256", digest: await sha256Hex(JSON.stringify(snapshot)) };
    if (dataHash !== await sha256Hex(JSON.stringify(S))) throw new Error("PMS records changed while the backup was being prepared. Try again.");
    return { payload: JSON.stringify(snapshot, null, 2), name: "aurelia-pms-backup-" + ymd(0) + "-" + dataHash.slice(0, 12) + ".json" };
  }
  async function downloadVerifiedBackup() {
    try {
      const snapshot = await createVerifiedBackupSnapshot();
      const blob = new Blob([snapshot.payload], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url; anchor.download = snapshot.name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast("Verified JSON backup download started.");
    } catch (error) { toast("Backup blocked: " + String(error.message || error)); }
  }
  async function createNativeDeviceBackup() {
    if (!nativeActionsAvailable()) { toast("Native device backup is available in the installed Android app. Use Download JSON Backup in this browser."); return; }
    if (pendingDeviceBackup) return;
    try {
      const snapshot = await createVerifiedBackupSnapshot();
      const requestId = "aurelia-backup-" + Date.now();
      pendingDeviceBackup = { requestId, name: snapshot.name };
      if (!nativeAction({ type: "backupDeviceNow", requestId, name: snapshot.name, payload: snapshot.payload })) {
        pendingDeviceBackup = null; toast("Could not start the native backup."); return;
      }
      toast("Creating and verifying the device restore point…");
    } catch (error) { pendingDeviceBackup = null; toast("Device backup blocked: " + String(error.message || error)); }
  }
  function chooseNativeBackupFolder() {
    if (!nativeActionsAvailable()) { toast("Choose a device backup folder from the installed Android app."); return; }
    const requestId = "aurelia-folder-" + Date.now();
    pendingBackupFolder = requestId;
    if (!nativeAction({ type: "chooseDeviceBackupFolder", requestId })) {
      pendingBackupFolder = null; toast("Could not open the Android folder picker.");
    }
  }
  function recoverLatestNativeBackup() {
    if (!nativeActionsAvailable()) { toast("Automatic device recovery is available in the installed Android app. Use Restore JSON here."); return; }
    const requestId = "aurelia-recover-" + Date.now();
    pendingDeviceRecovery = requestId;
    if (!nativeAction({ type: "recoverLatestBackup", requestId, exclude: [] })) {
      pendingDeviceRecovery = null; toast("Could not start device recovery.");
    }
  }
  window.aureliaNativeDeviceBackupResult = async (id, ok, error) => {
    if (!pendingDeviceBackup || String(id) !== String(pendingDeviceBackup.requestId)) return;
    const completed = pendingDeviceBackup; pendingDeviceBackup = null;
    if (!ok) { toast("Device backup failed: " + String(error || "unknown error")); return; }
    const previousBackup = { ...(S.deviceBackup || {}) }, previousAudit = S.audit.slice();
    S.deviceBackup = { ...previousBackup, verified: true, last: new Date().toISOString(), file: completed.name };
    addAudit("Device backup verified", completed.name);
    if (!(await persistMutation())) {
      S.deviceBackup = previousBackup; S.audit = previousAudit;
      toast("The device backup file was created, but its verification metadata was not saved to PMS storage.");
      return;
    }
    toast("Verified device restore point saved.");
  };
  window.aureliaNativeBackupFolderResult = async (id, ok, label) => {
    if (!pendingBackupFolder || String(id) !== String(pendingBackupFolder)) return;
    pendingBackupFolder = null;
    const previousBackup = { ...(S.deviceBackup || {}) }, previousAudit = S.audit.slice();
    S.deviceBackup = { ...previousBackup, folder: !!ok, folderLabel: String(label || "") };
    if (ok) addAudit("Device backup folder selected", String(label || "Selected folder"));
    if (!(await persistMutation())) {
      S.deviceBackup = previousBackup; S.audit = previousAudit;
      toast("Backup folder selection was not saved to PMS storage."); return;
    }
    toast(ok ? "Device backup folder selected." : (String(label || "Folder selection cancelled.")));
  };
  window.aureliaNativeDeviceBackupStatusResult = async (id, selected, backupExists) => {
    if (!pendingBackupFolder || String(id) !== String(pendingBackupFolder)) return;
    const previousBackup = { ...(S.deviceBackup || {}) };
    S.deviceBackup = { ...previousBackup, folder: !!selected, backupExists: !!backupExists };
    if (!(await persistMutation())) S.deviceBackup = previousBackup;
  };
  window.aureliaNativeRecoveryBackupResult = async (id, ok, payload, fileName) => {
    if (!pendingDeviceRecovery || String(id) !== String(pendingDeviceRecovery)) return;
    pendingDeviceRecovery = null;
    if (!ok) { toast("No verified device backup could be recovered. " + String(fileName || "")); return; }
    const previousState = JSON.stringify(S);
    let previousPhotos = {};
    try {
      const snapshot = JSON.parse(String(payload || ""));
      if (!snapshot || !snapshot.data || ![4, 5].includes(Number(snapshot.v))) throw new Error("Unsupported backup structure.");
      if (snapshot.integrity) {
        if (snapshot.integrity.algorithm !== "SHA-256" || await sha256Hex(JSON.stringify(Object.fromEntries(Object.entries(snapshot).filter(([key]) => key !== "integrity")))) !== snapshot.integrity.digest) {
          throw new Error("Backup checksum does not match its contents.");
        }
      } else if (snapshot.v === 5) throw new Error("The uploaded-workspace backup has no integrity checksum.");
      const restoredData = Array.isArray(snapshot.data.bookings) ? snapshot.data : migrateLegacyProjectState(snapshot.data);
      validatePhotoArchive(restoredData, snapshot.photoArchive || {});
      previousPhotos = await nativePhotoAction("photoArchive");
      if (snapshot.photoArchive) await nativePhotoAction("photoRestore", { archive: snapshot.photoArchive });
      normalizeLoadedState(restoredData);
      const saved = await saveState(true);
      if (!saved) throw new Error("Restored PMS records could not be durably saved.");
      S.deviceBackup = { ...(S.deviceBackup || {}), recoveredAt: new Date().toISOString(), recoveredFile: String(fileName || "") };
      if (!(await persistMutation())) throw new Error("The restored workspace was saved, but backup recovery metadata could not be saved.");
      render(); toast("Device backup restored and verified.");
    } catch (error) {
      try {
        normalizeLoadedState(JSON.parse(previousState));
        if (nativeActionsAvailable()) await nativePhotoAction("photoRestore", { archive: previousPhotos || {} });
        await saveState(true);
      } catch (rollbackError) { console.error("Device restore rollback failed", rollbackError); }
      toast("Restore blocked; the previous workspace was retained where possible. " + String(error.message || error));
    }
  };

  window.AureliaPmsContext = {
    getSettings: () => ({ name: S.settings.name || "Aurelia PMS", upi: S.settings.upi || "" }),
    getBookings: () => S.bookings.filter(booking => bookingDue(booking) > 0).map(booking => {
      const guest = getGuest(booking.g) || {};
      return {
        id: booking.id, guestName: booking.g, room: booking.room,
        balancePaise: Math.round(bookingDue(booking) * 100),
        guestPhone: guest.ph || booking.ph || booking.phone || ""
      };
    }),
    getTables: () => S.tables.filter(table => Array.isArray(table.o) && table.o.length > 0).map(table => ({
      id: String(table.n),
      amountPaise: Math.round(table.o.reduce((sum, item) => sum + (Number(item.unit) || 0) * (Number(item.qty) || 0), 0) * 100),
      guestName: table.guest || "Dining guest",
      phone: table.phone || ""
    })),
    toast: message => toast(message),
    render: () => render(),
    go: tab => { S.tab = tab; closeModal(); render(); },
    isPaymentTab: () => S.tab === "upi",
    importLegacyAlerts: () => importLegacyUpiAlerts(),
    launchUpi: uri => {
      let target;
      try { target = new URL(String(uri)); } catch (_) { return false; }
      if (target.protocol !== "upi:" && target.protocol !== "https:") return false;
      if (nativeAction({ type: "openUrl", url: target.href })) return true;
      try { window.location.assign(target.href); return true; } catch (_) { return false; }
    },
    launchExternalUrl: url => {
      let target;
      try { target = new URL(String(url)); } catch (_) { return false; }
      if (target.protocol !== "https:") return false;
      if (nativeAction({ type: "openUrl", url: target.href })) return true;
      try {
        const opened = window.open(target.href, "_blank", "noopener,noreferrer");
        if (!opened) window.location.assign(target.href);
        return true;
      } catch (_) { try { window.location.assign(target.href); return true; } catch (_) { return false; } }
    },
    openNotificationSettings: async () => {
      if (nativeAction({ type: "openNotificationAccessSettings" })) return true;
      const plugin = window.Capacitor?.Plugins?.CapacitorPmsStorage;
      if (plugin && typeof plugin.openNotificationAccessSettings === "function") {
        try { await plugin.openNotificationAccessSettings(); return true; } catch (_) { return false; }
      }
      return false;
    },
    applyFolioPayment: async (session, utr) => {
      const booking = getBooking(session.bookingId);
      const amount = Number(session.amountPaise) / 100;
      if (!booking) throw new Error("The linked guest folio no longer exists.");
      booking.pays = Array.isArray(booking.pays) ? booking.pays : [];
      const sessionMarker = "AURELIA-UPI:" + String(session.id);
      if (booking.pays.some(payment => payment.sessionId === session.id || payment.r === sessionMarker)) return true;
      if (!(amount > 0) || amount > bookingDue(booking) + 0.009) throw new Error("The folio balance changed. Refresh the collection before posting.");
      const beforePays = booking.pays.slice(), beforeRevenue = Number(S.todayRevenue) || 0, beforeAudit = S.audit.slice();
      const reference = String(utr || session.reference || session.id).trim().slice(0, 80);
      booking.pays.push({ a: amount, m: "Aurelia UPI", r: reference, sessionId: session.id, at: new Date().toISOString(), source: "AURELIA_UPI" });
      S.todayRevenue = beforeRevenue + amount;
      addAudit("Aurelia UPI payment posted", booking.g + " · Room " + booking.room + " · " + fmtMoney(amount) + " · " + (reference || "Bank credit verified"));
      if (!(await persistMutation())) {
        booking.pays = beforePays; S.todayRevenue = beforeRevenue; S.audit = beforeAudit;
        throw new Error("PMS folio payment was not saved. The verified Aurelia UPI payment remains pending posting for a safe retry.");
      }
      render();
      return true;
    },
    applyRestaurantPayment: async (session, utr) => {
      const table = S.tables.find(row => String(row.n) === String(session.tableId));
      const amount = Number(session.amountPaise) / 100;
      S.sales = Array.isArray(S.sales) ? S.sales : [];
      if (S.sales.some(sale => sale.aureliaUpiSessionId === session.id)) return true;
      if (!table || !Array.isArray(table.o) || !table.o.length) throw new Error("The linked dining ticket is no longer open.");
      const current = table.o.reduce((sum, item) => sum + (Number(item.unit) || 0) * (Number(item.qty) || 0), 0);
      if (!(amount > 0) || Math.abs(current - amount) > 0.009) throw new Error("The dining bill changed. Refresh the ticket before posting.");
      const beforeOrders = table.o.map(item => ({ ...item })), beforeSales = S.sales.slice();
      const beforeRevenue = Number(S.todayRevenue) || 0, beforeAudit = S.audit.slice();
      const now = new Date().toISOString();
      const sale = {
        id: "RS-UPI-" + String(session.id).replace(/[^A-Za-z0-9_-]/g, "").slice(-48),
        t: table.n, guest: table.guest || session.guestName || "Dining guest",
        phone: table.phone || session.guestPhone || "",
        items: beforeOrders.map(item => ({ ...item })), a: amount, m: "Aurelia UPI",
        ref: String(utr || session.reference || session.id).trim().slice(0, 80),
        aureliaUpiSessionId: session.id, at: now, status: "paid", postedToHotel: false
      };
      S.sales.push(sale); table.o = []; S.todayRevenue = beforeRevenue + amount;
      addAudit("Dining Aurelia UPI payment posted", sale.guest + " · Table " + table.n + " · " + fmtMoney(amount));
      if (!(await persistMutation())) {
        table.o = beforeOrders; S.sales = beforeSales; S.todayRevenue = beforeRevenue; S.audit = beforeAudit;
        throw new Error("Dining payment was not saved. The verified Aurelia UPI payment remains pending posting for a safe retry.");
      }
      render();
      return true;
    }
  };

  window.openAureliaUpiForFolio = function (id, requestedAmount) {
    const booking = getBooking(id);
    if (!booking) { toast("Guest folio not found."); return; }
    const due = bookingDue(booking);
    const amount = requestedAmount == null ? due : Number(requestedAmount);
    if (!(amount > 0) || amount > due + 0.009) { toast("Enter an amount within the current folio balance."); return; }
    if (!window.AureliaUPI) { toast("Aurelia UPI payment desk is still loading."); return; }
    closeModal();
    window.AureliaUPI.openCollection({
      kind: "folio", bookingId: booking.id, guestName: booking.g,
      guestPhone: getGuest(booking.g)?.ph || booking.ph || booking.phone || "",
      room: booking.room, amountPaise: Math.round(amount * 100),
      note: "Folio " + (booking.iv || ("Room " + booking.room))
    });
  };

  window.openAureliaUpiForDining = function (tableId) {
    const table = S.tables.find(row => String(row.n) === String(tableId));
    if (!table || !Array.isArray(table.o) || !table.o.length) { toast("Dining ticket has no open items."); return; }
    if (!window.AureliaUPI) { toast("Aurelia UPI payment desk is still loading."); return; }
    const amount = table.o.reduce((sum, item) => sum + (Number(item.unit) || 0) * (Number(item.qty) || 0), 0);
    closeModal();
    window.AureliaUPI.openCollection({
      kind: "restaurant", tableId: String(table.n),
      guestName: table.guest || "Dining guest", guestPhone: table.phone || "",
      amountPaise: Math.round(amount * 100), note: "Dining table " + table.n
    });
  };

  window.AureliaPaymentPolicy = Object.freeze({
    enabledMethods: Object.freeze(["AURELIA_UPI", "CASH", "BANK_TRANSFER"]),
    providerGatewaysEnabled: false, automaticSettlement: false,
    manualConfirmationRequired: true, notificationEvidenceCanSettle: false,
    qrGeneration: "LOCAL", currency: "INR"
  });

  async function importLegacyUpiAlerts() {
    if (!window.AureliaUPI || S.legacyAlertsImported || S.legacyAlertsImporting) return;
    const paymentState = window.AureliaUPI.getState?.();
    if (!paymentState?.loaded || paymentState?.loading || paymentState?.storageError) return;
    const alerts = (Array.isArray(S.upiAlerts) ? S.upiAlerts : []).filter(alert => alert && alert.status !== "RECONCILED");
    if (!alerts.length) { S.legacyAlertsImported = true; return; }
    S.legacyAlertsImporting = true;
    try {
      const results = await Promise.all(alerts.map(alert => {
        const amountPaise = Math.round(Number(alert.amount) * 100);
        if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new Error("Legacy UPI alert has an invalid amount.");
        return window.AureliaUPI.importSignal({
          id: alert.id, amountPaise, utr: alert.utr || "",
          source: alert.app || "LEGACY_PMS_ALERT",
          receivedAt: alert.at || new Date().toISOString(),
          rawText: "UPI payment received INR " + (amountPaise / 100).toFixed(2) + (alert.utr ? " UTR " + alert.utr : "")
        });
      }));
      if (results.length === alerts.length) { S.legacyAlertsImported = true; await persistMutation(); }
    } catch (error) { console.warn("Legacy UPI alert import deferred:", error); }
    finally { S.legacyAlertsImporting = false; }
  }

  /* Boot only after the durable store has been checked and any legacy data migrated. */
  loadState().finally(() => {
    S.deviceBackup = S.deviceBackup && typeof S.deviceBackup === "object" ? S.deviceBackup : { folder: false, verified: false, last: null };
    render();
    updateClock();
    setInterval(updateClock, 30000);
  });
})();
