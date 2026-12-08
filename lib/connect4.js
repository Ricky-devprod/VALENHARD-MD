class Connect4 {
    constructor(playerX = 'x', playerO = 'o') {
        this.playerX = playerX;
        this.playerO = playerO;
        this.cols = 7;
        this.rows = 6;
        // grid[col][row] — row 0 = bas de la colonne (la gravité remplit vers le haut)
        this.grid = Array.from({ length: this.cols }, () => Array(this.rows).fill(null));
        this._currentTurn = false; // false = X, true = O
        this.turns = 0;
        this._winner = null;
    }

    get currentTurn() {
        return this._currentTurn ? this.playerO : this.playerX;
    }

    get winner() {
        return this._winner;
    }

    get isFull() {
        return this.turns >= this.cols * this.rows;
    }

    // col est 0-indexé ici (le command handler convertit depuis l'entrée 1-7 de l'utilisateur)
    // Retour : 1 = coup joué, 0 = colonne pleine, -1 = colonne invalide ou partie déjà finie
    drop(player, col) {
        if (this._winner) return -1;
        if (!Number.isInteger(col) || col < 0 || col >= this.cols) return -1;

        const column = this.grid[col];
        const row = column.findIndex(c => c === null);
        if (row === -1) return 0; // colonne pleine

        const symbol = this._currentTurn ? 'O' : 'X';
        column[row] = symbol;
        this.turns++;

        if (this._checkWinAt(col, row, symbol)) {
            this._winner = this._currentTurn ? this.playerO : this.playerX;
        }

        this._currentTurn = !this._currentTurn;
        return 1;
    }

    // Vérifie les 4 axes (vertical, horizontal, 2 diagonales) en partant du dernier pion posé
    _checkWinAt(col, row, symbol) {
        const axes = [
            [[0, 1], [0, -1]],   // vertical
            [[1, 0], [-1, 0]],   // horizontal
            [[1, 1], [-1, -1]],  // diagonale montante
            [[1, -1], [-1, 1]],  // diagonale descendante
        ];
        for (const [dirA, dirB] of axes) {
            let count = 1;
            for (const [dc, dr] of [dirA, dirB]) {
                let c = col + dc, r = row + dr;
                while (c >= 0 && c < this.cols && r >= 0 && r < this.rows && this.grid[c][r] === symbol) {
                    count++;
                    c += dc; r += dr;
                }
            }
            if (count >= 4) return true;
        }
        return false;
    }

    // Retourne un tableau de lignes (du haut vers le bas) prêtes à afficher
    render() {
        const lines = [];
        for (let r = this.rows - 1; r >= 0; r--) {
            const line = [];
            for (let c = 0; c < this.cols; c++) {
                const v = this.grid[c][r];
                line.push(v === 'X' ? '🔴' : v === 'O' ? '🟡' : '⚪');
            }
            lines.push(line.join(' '));
        }
        return lines;
    }
}

module.exports = Connect4;
