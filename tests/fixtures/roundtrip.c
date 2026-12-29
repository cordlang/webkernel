#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// Compiled against wasi-libc, independent of the WAT fixtures.
int main(int argc, char **argv) {
    const char *label = getenv("LABEL");
    if (argc != 2 || !label) return 2;
    FILE *f = fopen(argv[1], "w");
    if (!f) { perror("create"); return 3; }
    if (fprintf(f, "%s:%s\n", label, argv[1]) < 0 || fclose(f)) return 4;
    f = fopen(argv[1], "r");
    if (!f) { perror("read"); return 5; }
    char line[128];
    if (!fgets(line, sizeof line, f) || fclose(f)) return 6;
    return fputs(line, stdout) < 0 ? 7 : 0;
}
