// CMD loads this before any ESM. Keep the entire file parseable as ES5.
'use strict';

var nodeMinimum = require.main === module && process.argv[2] === 'sqlite' ? '26.0.0' : '22.0.0';

function isAtLeast(version, minimum) {
  var actual = version.split('.');
  var required = minimum.split('.');
  for (var i = 0; i < 3; i++) {
    var difference = Number(actual[i]) - Number(required[i]);
    if (difference) return difference > 0;
  }
  return true;
}

function nodeIssue(raw) {
  var match = /^v([0-9]{1,8}[.][0-9]{1,8}[.][0-9]{1,8})$/.exec(raw);
  var exact = match && match[0] === raw;
  if (exact && isAtLeast(match[1], nodeMinimum)) return '';
  var state = exact ? ' ' + match[0] + ' は未対応です' : ' の実行版を確認できません';
  return 'Node.js' + state + '。Node.js ' + nodeMinimum + ' 以上の正式版を PATH に用意してください。';
}

module.exports = { nodeMinimum: nodeMinimum, nodeIssue: nodeIssue, isAtLeast: isAtLeast };
if (require.main === module && nodeIssue(process.version)) process.exit(1);