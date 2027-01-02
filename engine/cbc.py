"""A small 0/1 model and the call to the CBC solver behind every squad solve.

PuLP built the same model through an object per term and took about half of each solve, which a guest
waits for (nearly 30 solves in one forecast). This writes the model file directly. The file is the one PuLP
wrote, byte for byte, so CBC returns the same squads. The column order settles which of two equal
squads it picks, so keep it when changing anything here. PuLP is still what ships the CBC program."""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

from pulp import PULP_CBC_CMD

# The squad models are small (a few hundred columns): cut generation, heuristics and CBC's own
# preprocessing cost more time than they save. None of them changes the optimum, only how it is found.
_CBC_ARGS = ["-max", "-cuts", "off", "-heuristics", "off", "-preprocess", "off"]
# The exception: CBC's "Rens" heuristic (search near the fractional answer first) halves a Wildcard
# over several weeks, the slowest solve there is, and does nothing for the small ones.
_BIG_ARGS = ["-Rens", "on"]


class Model:
    """Maximise ``objective`` over whole-number variables. A variable is its name; every one is 0/1
    unless added with ``binary=False`` (then 0 or more)."""

    def __init__(self) -> None:
        self._column: dict[str, list[tuple[int, float]]] = {}
        self._binary: dict[str, bool] = {}
        self._rows: list[tuple[str, float]] = []
        self.objective: dict[str, float] = {}

    def var(self, name: str, *, binary: bool = True) -> str:
        self._column[name] = []
        self._binary[name] = binary
        return name

    def add(self, terms: dict[str, float], sense: str, rhs: float) -> None:
        """One constraint: the sum of ``terms`` (name -> coefficient), ``sense`` ("E", "L" or "G" for
        equal, at most, at least), ``rhs``."""
        row = len(self._rows)
        self._rows.append((sense, rhs))
        for name, coef in terms.items():
            self._column[name].append((row, coef))

    def text(self) -> tuple[str, list[str]]:
        """The model in MPS format, and the variable names in column order."""
        names = sorted(self._column)
        out = ["*SENSE:Maximize\nNAME          MODEL\nROWS\n N  OBJ\n"]
        out += [f" {sense}  C{i:07d}\n" for i, (sense, _) in enumerate(self._rows)]
        out.append("COLUMNS\n")
        for j, name in enumerate(names):
            out.append("    MARK      'MARKER'                 'INTORG'\n")
            out += [f"    X{j:07d}  C{row:07d}  {coef: .12e}\n" for row, coef in self._column[name]]
            if self.objective.get(name):  # a 0 is left out
                out.append(f"    X{j:07d}  OBJ       {self.objective[name]: .12e}\n")
            out.append("    MARK      'MARKER'                 'INTEND'\n")
        out.append("RHS\n")
        out += [f"    RHS       C{i:07d}  {rhs: .12e}\n" for i, (_, rhs) in enumerate(self._rows)]
        out.append("BOUNDS\n")
        out += [
            f" BV BND       X{j:07d}\n" if self._binary[name] else f" LO BND       X{j:07d}  {0: .12e}\n"
            for j, name in enumerate(names)
        ]
        out.append("ENDATA\n")
        return "".join(out), names

    def solve(self, *, big: bool = False) -> dict[str, float] | None:
        """The best solution (a variable it leaves out is 0), or None when none exists.
        ``big`` picks the settings for a model with a whole new squad to find over several weeks."""
        text, names = self.text()
        with tempfile.TemporaryDirectory(prefix="squad-") as folder:
            model, solution = Path(folder, "model.mps"), Path(folder, "model.sol")
            model.write_text(text)
            subprocess.run(
                [
                    PULP_CBC_CMD.pulp_cbc_path, str(model),
                    *_CBC_ARGS, *(_BIG_ARGS if big else []),
                    "-solve", "-solution", str(solution),
                ],
                check=True,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            status, *lines = solution.read_text().splitlines()
        if not status.startswith("Optimal"):
            return None
        # "      3 X0000003        1        5.2", with "**" in front of a value outside its bounds
        columns = (line.replace("**", "").split() for line in lines)
        return {names[int(c[1][1:])]: float(c[2]) for c in columns if c and c[1].startswith("X")}
