export const SUPPORTED_LANGUAGES = [
  {
    key: "python",
    name: "Python",
    extension: ".py",
    monacoLanguage: "python",
    judge0Id: 109,
    fallbackJudge0Ids: [113, 100, 92, 71],
    nameMatch: /^Python\s*\(3\./i,
    defaultCode: `# Python 3 — MentorHub Live Coding
def greet(name: str) -> str:
    return f"Hello, {name}! Ready for 1-on-1 mentoring."

if __name__ == "__main__":
    import sys
    user_input = sys.stdin.read().strip() or "MentorHub"
    print(greet(user_input))
`,
  },
  {
    key: "c",
    name: "C",
    extension: ".c",
    monacoLanguage: "c",
    judge0Id: 103,
    fallbackJudge0Ids: [110, 104, 50, 49, 48],
    nameMatch: /^C\s*\((GCC|Clang)/i,
    defaultCode: `#include <stdio.h>

int main(void) {
    char name[128] = "MentorHub";
    if (scanf("%127s", name) != 1) {
        snprintf(name, sizeof(name), "MentorHub");
    }
    printf("Hello, %s from C!\\n", name);
    return 0;
}
`,
  },
  {
    key: "cpp",
    name: "C++",
    extension: ".cpp",
    monacoLanguage: "cpp",
    judge0Id: 105,
    fallbackJudge0Ids: [76, 54, 53, 52],
    nameMatch: /^C\+\+\s*\((GCC|Clang)/i,
    defaultCode: `#include <iostream>
#include <string>

int main() {
    std::string name;
    if (!std::getline(std::cin, name) || name.empty()) {
        name = "MentorHub";
    }
    std::cout << "Hello, " << name << " from C++!" << std::endl;
    return 0;
}
`,
  },
  {
    key: "java",
    name: "Java",
    extension: ".java",
    monacoLanguage: "java",
    judge0Id: 91,
    fallbackJudge0Ids: [62],
    nameMatch: /^Java\s*\(/i,
    defaultCode: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        String name = scanner.hasNextLine() ? scanner.nextLine().trim() : "";
        if (name.isEmpty()) {
            name = "MentorHub";
        }
        System.out.println("Hello, " + name + " from Java!");
    }
}
`,
  },
  {
    key: "javascript",
    name: "JavaScript",
    extension: ".js",
    monacoLanguage: "javascript",
    judge0Id: 102,
    fallbackJudge0Ids: [97, 93, 63],
    nameMatch: /^JavaScript\s*\(Node\.js/i,
    defaultCode: `const fs = require("fs");

function main() {
  const input = fs.readFileSync(0, "utf8").trim() || "MentorHub";
  console.log(\`Hello, \${input} from JavaScript!\`);
}

main();
`,
  },
  {
    key: "typescript",
    name: "TypeScript",
    extension: ".ts",
    monacoLanguage: "typescript",
    judge0Id: 101,
    fallbackJudge0Ids: [94, 74],
    nameMatch: /^TypeScript\s*\(/i,
    defaultCode: `declare function require(name: string): {
  readFileSync(fd: number, encoding: string): string;
};

const fs = require("fs");

function formatGreeting(target: string): string {
  return \`Hello, \${target} from TypeScript!\`;
}

const rawInput = fs.readFileSync(0, "utf8").trim() || "MentorHub";
console.log(formatGreeting(rawInput));
`,
  },
  {
    key: "csharp",
    name: "C#",
    extension: ".cs",
    monacoLanguage: "csharp",
    judge0Id: 51,
    fallbackJudge0Ids: [],
    nameMatch: /^C#\s*\(/i,
    defaultCode: `using System;

public class Program {
    public static void Main(string[] args) {
        string input = Console.In.ReadToEnd().Trim();
        if (string.IsNullOrEmpty(input)) input = "MentorHub";
        Console.WriteLine($"Hello, {input} from C#!");
    }
}
`,
  },
  {
    key: "go",
    name: "Go",
    extension: ".go",
    monacoLanguage: "go",
    judge0Id: 107,
    fallbackJudge0Ids: [106, 95, 60],
    nameMatch: /^Go\s*\(/i,
    defaultCode: `package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

func main() {
	reader := bufio.NewReader(os.Stdin)
	line, _ := reader.ReadString('\\n')
	name := strings.TrimSpace(line)
	if name == "" {
		name = "MentorHub"
	}
	fmt.Printf("Hello, %s from Go!\\n", name)
}
`,
  },
  {
    key: "rust",
    name: "Rust",
    extension: ".rs",
    monacoLanguage: "rust",
    judge0Id: 108,
    fallbackJudge0Ids: [73],
    nameMatch: /^Rust\s*\(/i,
    defaultCode: `use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    let _ = io::stdin().read_to_string(&mut input);
    let trimmed = input.trim();
    let name = if trimmed.is_empty() { "MentorHub" } else { trimmed };
    println!("Hello, {} from Rust!", name);
}
`,
  },
  {
    key: "php",
    name: "PHP",
    extension: ".php",
    monacoLanguage: "php",
    judge0Id: 98,
    fallbackJudge0Ids: [68],
    nameMatch: /^PHP\s*\(/i,
    defaultCode: `<?php
$input = trim(stream_get_contents(STDIN));
if ($input === "") {
    $input = "MentorHub";
}
echo "Hello, " . $input . " from PHP!\\n";
`,
  },
  {
    key: "ruby",
    name: "Ruby",
    extension: ".rb",
    monacoLanguage: "ruby",
    judge0Id: 72,
    fallbackJudge0Ids: [],
    nameMatch: /^Ruby\s*\(/i,
    defaultCode: `input = STDIN.read.strip
name = input.empty? ? "MentorHub" : input
puts "Hello, #{name} from Ruby!"
`,
  },
  {
    key: "swift",
    name: "Swift",
    extension: ".swift",
    monacoLanguage: "swift",
    judge0Id: 83,
    fallbackJudge0Ids: [],
    nameMatch: /^Swift\s*\(/i,
    defaultCode: `let input = readLine()?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
let name = input.isEmpty ? "MentorHub" : input
print("Hello, \\(name) from Swift!")
`,
  },
  {
    key: "kotlin",
    name: "Kotlin",
    extension: ".kt",
    monacoLanguage: "kotlin",
    judge0Id: 111,
    fallbackJudge0Ids: [78],
    nameMatch: /^Kotlin\s*\(/i,
    defaultCode: `fun main() {
    val input = generateSequence(::readLine).joinToString("\\n").trim()
    val name = if (input.isEmpty()) "MentorHub" else input
    println("Hello, $name from Kotlin!")
}
`,
  },
  {
    key: "r",
    name: "R",
    extension: ".r",
    monacoLanguage: "r",
    judge0Id: 99,
    fallbackJudge0Ids: [80],
    nameMatch: /^R\s*\(/i,
    defaultCode: `con <- file("stdin")
lines <- readLines(con, warn = FALSE)
close(con)
name <- ifelse(length(lines) > 0 && nzchar(trimws(lines[1])), trimws(lines[1]), "MentorHub")
cat(sprintf("Hello, %s from R!\\n", name))
`,
  },
  {
    key: "bash",
    name: "Bash",
    extension: ".sh",
    monacoLanguage: "shell",
    judge0Id: 46,
    fallbackJudge0Ids: [],
    nameMatch: /^Bash\s*\(/i,
    defaultCode: `#!/usr/bin/env bash
read -r NAME || true
if [ -z "$NAME" ]; then
  NAME="MentorHub"
fi
echo "Hello, $NAME from Bash!"
`,
  },
  {
    key: "scala",
    name: "Scala",
    extension: ".scala",
    monacoLanguage: "scala",
    judge0Id: 112,
    fallbackJudge0Ids: [81],
    nameMatch: /^Scala\s*\(/i,
    defaultCode: `import scala.io.StdIn

object Main {
  def main(args: Array[String]): Unit = {
    val raw = Option(StdIn.readLine()).getOrElse("").trim
    val name = if (raw.isEmpty) "MentorHub" else raw
    println(s"Hello, $name from Scala!")
  }
}
`,
  },
  {
    key: "perl",
    name: "Perl",
    extension: ".pl",
    monacoLanguage: "perl",
    judge0Id: 85,
    fallbackJudge0Ids: [],
    nameMatch: /^Perl\s*\(/i,
    defaultCode: `use strict;
use warnings;

my $input = do { local $/; <STDIN> } // '';
$input =~ s/^\\s+|\\s+$//g;
$input = 'MentorHub' if $input eq '';
print "Hello, $input from Perl!\\n";
`,
  },
  {
    key: "haskell",
    name: "Haskell",
    extension: ".hs",
    monacoLanguage: "haskell",
    judge0Id: 61,
    fallbackJudge0Ids: [],
    nameMatch: /^Haskell\s*\(/i,
    defaultCode: `main :: IO ()
main = do
  input <- getContents
  let trimmed = unwords (words input)
      target = if null trimmed then "MentorHub" else trimmed
  putStrLn ("Hello, " ++ target ++ " from Haskell!")
`,
  },
  {
    key: "lua",
    name: "Lua",
    extension: ".lua",
    monacoLanguage: "lua",
    judge0Id: 64,
    fallbackJudge0Ids: [],
    nameMatch: /^Lua\s*\(/i,
    defaultCode: `local input = io.read("*a") or ""
input = input:match("^%s*(.-)%s*$")
if input == "" then input = "MentorHub" end
print("Hello, " .. input .. " from Lua!")
`,
  },
  {
    key: "dart",
    name: "Dart",
    extension: ".dart",
    monacoLanguage: "dart",
    judge0Id: 90,
    fallbackJudge0Ids: [],
    nameMatch: /^Dart\s*\(/i,
    defaultCode: `import 'dart:io';

void main() {
  final raw = stdin.readLineSync()?.trim() ?? '';
  final name = raw.isEmpty ? 'MentorHub' : raw;
  print('Hello, $name from Dart!');
}
`,
  },
];

export const LANGUAGE_BY_KEY = new Map(
  SUPPORTED_LANGUAGES.map((lang) => [lang.key, lang])
);
